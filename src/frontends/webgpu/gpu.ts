export type Gpu = {
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  canvas: HTMLCanvasElement;
};

/** Shared vertex format for generated geometry and loaded models. */
export const VERTEX_FLOATS = 8;
export const VERTEX_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: VERTEX_FLOATS * 4,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'float32x2' },
  ],
};

export async function createGpu(canvas: HTMLCanvasElement): Promise<Gpu> {
  if (!('gpu' in navigator)) throw new Error('This browser has no WebGPU.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter is available.');
  // Block formats a phone samples, for textures.ts, and the half floats its encoder prefers.
  const optional: GPUFeatureName[] = [
    'texture-compression-astc',
    'texture-compression-etc2',
    'shader-f16',
  ];
  const device = await adapter.requestDevice({
    requiredFeatures: optional.filter((feature) => adapter.features.has(feature)),
  });
  device.addEventListener('uncapturederror', (event) => {
    console.error('WebGPU:', event.error.message);
  });

  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('The canvas has no WebGPU context.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });

  return { device, context, format, canvas };
}

/** A triangle that covers the screen, drawn with three vertices and no buffer. */
export function drawFullscreen(pass: GPURenderPassEncoder, instances = 1, firstInstance = 0) {
  pass.draw(3, instances, 0, firstInstance);
}
