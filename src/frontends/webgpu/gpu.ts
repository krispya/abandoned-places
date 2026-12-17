export type Gpu = {
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  canvas: HTMLCanvasElement;
};

export async function createGpu(canvas: HTMLCanvasElement): Promise<Gpu> {
  if (!('gpu' in navigator)) throw new Error('This browser has no WebGPU.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter is available.');
  const device = await adapter.requestDevice();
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
