import { drawFullscreen, VERTEX_LAYOUT } from './gpu.ts';
import { VELOCITY_FORMAT } from './motion.ts';
import type { LoadedModel } from './models.ts';
import type { Visibility } from './visibility.ts';
import shader from './shaders/contact.wgsl?raw';

const SIZE = 192;
const GRID = 12;

/**
 * One layer per model, baked from its geometry so that loading a new chunk never needs
 * another shadow pass. A model with no geometry yet has an empty layer, baked again when
 * some arrives.
 */
function createBaker(device: GPUDevice, module: GPUShaderModule, models: LoadedModel[]) {
  const format = 'r8unorm';
  const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const project = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vsProject', buffers: [VERTEX_LAYOUT], constants: { GRID } },
    fragment: { module, entryPoint: 'fsProject', targets: [{ format }] },
  });
  const average = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vsAverage' },
    fragment: { module, entryPoint: 'fsAverage', targets: [{ format }], constants: { GRID } },
  });
  const contacts = device.createTexture({
    size: [SIZE, SIZE, Math.max(1, models.length)],
    format,
    usage,
  });
  const extents = models.map(({ min, max }) => {
    const margin = (max[1] - min[1]) * 0.68;
    return [Math.max(-min[0], max[0]) + margin, Math.max(-min[2], max[2]) + margin] as const;
  });

  function bake(layers: Iterable<number>) {
    const scratch = device.createTexture({ size: [SIZE * GRID, SIZE * GRID], format, usage });
    const silhouettes = scratch.createView();
    const source = device.createBindGroup({
      layout: average.getBindGroupLayout(0),
      entries: [{ binding: 1, resource: silhouettes }],
    });
    const encoder = device.createCommandEncoder();
    const begin = (view: GPUTextureView) =>
      encoder.beginRenderPass({
        colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
      });
    for (const layer of layers) {
      const buffer = device.createBuffer({
        size: 8,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buffer, 0, new Float32Array(extents[layer]!));
      const pass = begin(silhouettes);
      pass.setPipeline(project);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: project.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: { buffer } }],
        })
      );
      for (const part of models[layer]!.parts) {
        pass.setVertexBuffer(0, part.vertexBuffer);
        pass.setIndexBuffer(part.indexBuffer, part.indexFormat);
        const range = part.levels[1]!;
        pass.drawIndexed(range.count, GRID * GRID, range.first);
      }
      pass.end();

      const reduce = begin(
        contacts.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 })
      );
      reduce.setPipeline(average);
      reduce.setBindGroup(0, source);
      drawFullscreen(reduce);
      reduce.end();
    }
    device.queue.submit([encoder.finish()]);
    scratch.destroy();
  }
  bake(models.keys());
  return { extents, contacts, bake };
}

/** One instanced draw over the floor. Use the same depth buffer as the opaque scene. */
export function createContacts(
  device: GPUDevice,
  models: LoadedModel[],
  frame: GPUBuffer,
  format: GPUTextureFormat,
  depthFormat: GPUTextureFormat,
  samples: number,
  capacity: number
) {
  const module = device.createShaderModule({ code: shader });
  const { contacts, extents, bake } = createBaker(device, module, models);
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vsContact',
      buffers: [
        {
          arrayStride: 32,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x4' },
            { shaderLocation: 1, offset: 16, format: 'float32x4' },
          ],
        },
      ],
    },
    fragment: {
      module,
      entryPoint: 'fsContact',
      targets: [
        {
          format,
          blend: {
            color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'zero', dstFactor: 'one' },
          },
        },
        // Contact shading darkens the floor without replacing its motion.
        { format: VELOCITY_FORMAT, writeMask: 0 },
      ],
    },
    depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: 'less-equal' },
    primitive: { topology: 'triangle-strip' },
    multisample: { count: samples },
  });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 2, resource: { buffer: frame } },
      { binding: 3, resource: contacts.createView({ dimension: '2d-array' }) },
      { binding: 4, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
    ],
  });
  const data = new Float32Array(capacity * 8);
  const buffer = device.createBuffer({
    size: data.byteLength,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.VERTEX,
  });
  let count = 0;
  return {
    destroy() {
      buffer.destroy();
      contacts.destroy();
    },
    /** Bakes a model's layer again, from the geometry it has now. */
    bake: (id: number) => bake([id]),
    // The centre and two half axes preserve the orientation and scale of each instance.
    add(id: number, mat: ArrayLike<number>, at: number, visible: Visibility['visible']) {
      // A prop can sink partway into the carpet. Its shadow stays on the floor.
      if (mat[at + 13]! > 0 || mat[at + 5]! <= 0) return;
      // A plant just off screen can still cast a visible shadow.
      const [u, v] = extents[id]!;
      const ux = mat[at]! * u,
        uz = mat[at + 2]! * u;
      const vx = mat[at + 8]! * v,
        vz = mat[at + 10]! * v;
      const hx = Math.abs(ux) + Math.abs(vx);
      const hz = Math.abs(uz) + Math.abs(vz);
      if (!visible(mat[at + 12]!, 0, mat[at + 14]!, hx, 0, hz)) return;
      if (count >= capacity) throw new Error('Too many contact shadows.');
      const i = count++ * 8;
      data[i] = mat[at + 12]!;
      data[i + 1] = 0;
      data[i + 2] = mat[at + 14]!;
      data[i + 3] = id;
      data[i + 4] = ux;
      data[i + 5] = uz;
      data[i + 6] = vx;
      data[i + 7] = vz;
    },
    draw(pass: GPURenderPassEncoder) {
      if (count === 0) return;
      device.queue.writeBuffer(buffer, 0, data, 0, count * 8);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.setVertexBuffer(0, buffer);
      pass.draw(4, count);
      count = 0;
    },
  };
}
