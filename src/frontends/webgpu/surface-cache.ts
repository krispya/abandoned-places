import { CELL } from '../../level/maze.ts';
import { TRACKED_LAMPS, type LampTracker } from './lamp-tracker.ts';

// Keep in step with surface-cache.wgsl.
const CACHE_CELLS = 32;
const PATCHES = CACHE_CELLS * CACHE_CELLS * 24;
const PATCH_BYTES = 80;
const PROBE_LAYERS = 9;
const PROBES = 32 * 32 * PROBE_LAYERS;
const PROBE_BYTES = 160;
/** Cells across the square around a moving lamp that is solved every frame. */
const NEAR_CELLS = 8;
const NEAR_PATCHES = NEAR_CELLS * NEAR_CELLS * 24;
/** Two probes a cell each way, and the layers up to an ordinary ceiling. */
const NEAR_PROBES = (NEAR_CELLS * 2) ** 2 * 5;
/** Frames of updates after the last change. By then every patch has seen its share of rays. */
const SETTLE = 900;
const PARAM_BYTES = 64 + TRACKED_LAMPS * 48;

export type CacheQuality = {
  /** One patch and one probe in this many is updated each frame. A power of two. */
  stride: number;
  rays: number;
  probeRays: number;
};

/** Solves bounced light on the surfaces around the camera, a few rays at a time. */
export function createSurfaceCache(
  device: GPUDevice,
  module: GPUShaderModule,
  frame: GPUBuffer,
  cells: GPUBuffer,
  irradiance: GPUTextureView,
  direction: GPUTextureView,
  constants: Record<string, number>,
  quality: CacheQuality
) {
  const storage = (label: string, size: number) =>
    device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const patches = storage('Surface patches', PATCHES * PATCH_BYTES);
  const probes = storage('Probe shares', PROBES * PROBE_BYTES);
  // One for the turn every patch and probe takes, one for what is around a moving lamp.
  const [params, nearParams] = [0, 1].map(() =>
    device.createBuffer({
      size: PARAM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
  ) as [GPUBuffer, GPUBuffer];
  const pipeline = (entryPoint: string) =>
    device.createComputePipeline({
      label: entryPoint,
      layout: 'auto',
      compute: { module, entryPoint, constants: { ...constants, SURFACE_CACHE: 1, RAY_CELLS: 14 } },
    });
  const group = (from: GPUComputePipeline, entries: [number, GPUBindingResource][]) =>
    device.createBindGroup({
      layout: from.getBindGroupLayout(0),
      entries: entries.map(([binding, resource]) => ({ binding, resource })),
    });
  const [relight, gather, mix] = ['relight', 'gatherProbes', 'mixShares'].map(pipeline) as [
    GPUComputePipeline,
    GPUComputePipeline,
    GPUComputePipeline,
  ];
  const [f, c, p, s, b] = [frame, cells, params, patches, probes].map((buffer) => ({ buffer }));
  const relightWith = (settings: GPUBuffer) =>
    group(relight, [
      [0, f!],
      [1, c!],
      [14, { buffer: settings }],
      [15, s!],
    ]);
  const gatherWith = (settings: GPUBuffer) =>
    group(gather, [
      [0, f!],
      [1, c!],
      [14, { buffer: settings }],
      [15, s!],
      [16, b!],
    ]);
  const [relightGroup, relightNear] = [relightWith(params), relightWith(nearParams)];
  const [gatherGroup, gatherNear] = [gatherWith(params), gatherWith(nearParams)];
  const mixGroup = group(mix, [
    [0, f!],
    [1, c!],
    [14, p!],
    [16, b!],
    [8, irradiance],
    [9, direction],
  ]);
  const data = new ArrayBuffer(PARAM_BYTES);
  const ints = new Int32Array(data);
  const words = new Uint32Array(data);
  const floats = new Float32Array(data);
  const { stride, rays, probeRays } = quality;
  let tick = 0;
  let settle = SETTLE;
  let key = '';
  let mixed: number[] = [];

  return {
    patches,
    probes,
    destroy() {
      for (const buffer of [patches, probes, params, nearParams]) buffer.destroy();
    },
    /** Something in the plan or its lights changed. Solve for a while longer. */
    wake() {
      settle = SETTLE;
    },
    /** `powers` is everything that weighs one share of the light against another. */
    update(
      encoder: GPUCommandEncoder,
      x: number,
      z: number,
      depth: number,
      gain: number,
      powers: ArrayLike<number>,
      lamps: LampTracker
    ) {
      const cell = [Math.floor(x / CELL), Math.floor(z / CELL)];
      const now = [...cell, Math.round(depth * 64)].join();
      if (now !== key || lamps.changed) settle = SETTLE;
      key = now;
      // Once the light has settled there is nothing to do until a switch moves.
      if (settle === 0 && gain === mixed[0] && mixed.every((v, i) => i === 0 || v === powers[i - 1]))
        return;
      mixed = [gain, ...Array.from(powers)];
      ints[0] = cell[0]! - CACHE_CELLS / 2;
      ints[1] = cell[1]! - CACHE_CELLS / 2;
      words.set([tick, tick % stride, stride, rays, probeRays], 2);
      floats[7] = gain;
      ints.set([0, 0, 0, lamps.count], 8);
      ints[12] = 0;
      floats.set(lamps.data, 16);
      const { moving } = lamps;
      if (moving) {
        // Cells on the grid that the lamp is in the middle of.
        ints[8] = Math.round(moving[0] / CELL) - NEAR_CELLS / 2;
        ints[9] = Math.round(moving[2] / CELL) - NEAR_CELLS / 2;
        ints[12] = NEAR_CELLS;
      }
      device.queue.writeBuffer(params, 0, data);
      if (moving) {
        ints[10] = NEAR_CELLS;
        words[2] = tick + 7919;
        device.queue.writeBuffer(nearParams, 0, data);
      }
      const pass = encoder.beginComputePass({ label: 'Surface cache' });
      if (settle > 0) {
        pass.setPipeline(relight);
        pass.setBindGroup(0, relightGroup);
        pass.dispatchWorkgroups(Math.ceil(PATCHES / stride / 64));
        pass.setPipeline(gather);
        pass.setBindGroup(0, gatherGroup);
        pass.dispatchWorkgroups(Math.ceil(PROBES / stride / 64));
        settle--;
        tick++;
      }
      if (moving) {
        pass.setPipeline(relight);
        pass.setBindGroup(0, relightNear);
        pass.dispatchWorkgroups(NEAR_PATCHES / 64);
        pass.setPipeline(gather);
        pass.setBindGroup(0, gatherNear);
        pass.dispatchWorkgroups(NEAR_PROBES / 64);
      }
      pass.setPipeline(mix);
      pass.setBindGroup(0, mixGroup);
      pass.dispatchWorkgroups(8, 8, PROBE_LAYERS);
      pass.end();
    },
  };
}
