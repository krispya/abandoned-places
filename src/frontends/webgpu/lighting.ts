import {
  CELL,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  PANEL_HALF_SIZE,
  WALL_HEIGHT,
  WALL_THICKNESS,
} from '../../level/maze.ts';

// Two samples per axis per cell, with one layer beneath the office floor and eight
// from ankle height to the top of the column hall.
const PROBE_WIDTH = 32;
const LAYERS = 9;
export const FOG_RANGE = 32;

/** The trace and both sampling passes must use the same origin even at
 * negative cell boundaries. Snap once on the CPU and pass it to all three. */
export function createProbePlan() {
  let previous: number[] = [];
  const origin = new Float32Array(2);
  return {
    origin,
    invalidate() {
      previous = [];
    },
    refresh(x: number, z: number, mains: number, outage: number, depth: number, turn = 0) {
      // The pre-entry flash is applied at shading time. Only mains and room
      // circuits change the distribution of light within the grid, or its colour.
      const cell = [Math.floor(x / CELL), Math.floor(z / CELL)];
      const key = [...cell, mains, outage, Math.round(depth * 32), turn];
      if (key.every((value, i) => previous[i] === value)) return false;
      previous = key;
      origin[0] = key[0]! - PROBE_WIDTH / 4;
      origin[1] = key[1]! - PROBE_WIDTH / 4;
      return true;
    },
  };
}

export function createLighting(
  device: GPUDevice,
  module: GPUShaderModule,
  frame: GPUBuffer,
  cells: GPUBuffer,
  shadows: GPUTextureView,
  gridSize: number,
  fogSlices = 48
) {
  const volume = (label: string, size: [number, number, number]) =>
    device.createTexture({
      label,
      size,
      dimension: '3d',
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
  const size: [number, number, number] = [PROBE_WIDTH, PROBE_WIDTH, LAYERS];
  const lightTexture = volume('Diffuse radiance', size);
  const directionTexture = volume('First radiance moment', size);
  const irradiance = lightTexture.createView();
  const direction = directionTexture.createView();
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const constants = {
    CELL,
    DOOR_WIDTH,
    DOOR_HEIGHT,
    WALL_HEIGHT,
    WALL_THICKNESS,
    PANEL_HALF_SIZE,
    GRID_SIZE: gridSize,
  };
  const pipeline = (entryPoint: string) =>
    device.createComputePipeline({
      label: entryPoint,
      layout: 'auto',
      compute: { module, entryPoint, constants },
    });
  const trace = pipeline('traceProbes');
  const scatter = pipeline('scatterLight');
  const inputs = [
    { binding: 0, resource: { buffer: frame } },
    { binding: 1, resource: { buffer: cells } },
  ];
  const traceGroup = device.createBindGroup({
    layout: trace.getBindGroupLayout(0),
    entries: [...inputs, { binding: 8, resource: irradiance }, { binding: 9, resource: direction }],
  });
  const plan = createProbePlan();
  return {
    irradiance,
    direction,
    sampler,
    destroy() {
      lightTexture.destroy();
      directionTexture.destroy();
    },
    invalidate: () => plan.invalidate(),
    update(
      encoder: GPUCommandEncoder,
      x: number,
      z: number,
      mains: number,
      outage: number,
      depth: number,
      turn: number
    ) {
      if (!plan.refresh(x, z, mains, outage, depth, turn)) return plan.origin;
      const pass = encoder.beginComputePass({ label: 'Diffuse bounce' });
      pass.setPipeline(trace);
      pass.setBindGroup(0, traceGroup);
      pass.dispatchWorkgroups(PROBE_WIDTH / 4, PROBE_WIDTH / 4, LAYERS);
      pass.end();
      return plan.origin;
    },
    createFog(width: number, height: number) {
      const w = Math.ceil(width / 12),
        h = Math.ceil(height / 12);
      const texture = volume('Integrated scattering', [w, h, fogSlices]);
      const view = texture.createView();
      const group = device.createBindGroup({
        layout: scatter.getBindGroupLayout(0),
        entries: [
          ...inputs,
          { binding: 3, resource: shadows },
          { binding: 5, resource: irradiance },
          { binding: 7, resource: sampler },
          { binding: 10, resource: view },
        ],
      });
      return {
        view,
        destroy: () => texture.destroy(),
        draw(encoder: GPUCommandEncoder) {
          const pass = encoder.beginComputePass({ label: 'Light scattering' });
          pass.setPipeline(scatter);
          pass.setBindGroup(0, group);
          pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
          pass.end();
        },
      };
    },
  };
}
