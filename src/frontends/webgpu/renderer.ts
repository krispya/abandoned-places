import { R, type World } from 'koota';
import { vec3, type Mat4, type Vec3 } from 'math';
import { Camera, View } from '../../camera/traits.ts';
import { Dream } from '../../dream/traits.ts';
import {
  PANEL_RADIANCE,
  materialId,
  type MaterialDescription,
  type ModelDescription,
} from '../../level/catalog.ts';
import { SPAN } from '../../level/layout.ts';
import { MAX_DROP } from '../../level/floors.ts';
import {
  CELL,
  CHUNK_CELLS,
  CHUNK_SIZE,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  GARDEN_HEIGHT,
  PANEL_HALF_SIZE,
  HALL_HEIGHT,
  HALL_COLUMN,
  PILLAR_HALF_SIZE,
  WALL_HEIGHT,
  WALL_THICKNESS,
  lightColor,
} from '../../level/maze.ts';
import { Chunk, ChunkCells, type ChunkPlan, DoorCycle, Outage } from '../../level/traits.ts';
import { Time } from '../../time/traits.ts';
import { createContacts } from './contact.ts';
import { CHUNK_OVERHANG, buildChunkMesh, type Batch } from './geometry.ts';
import { loadGltf } from './gltf.ts';
import { createGpu, drawFullscreen, VERTEX_LAYOUT, type Gpu } from './gpu.ts';
import { createLighting, FOG_RANGE } from './lighting.ts';
import {
  createMaterialFactory,
  createMaterialLayout,
  type Material,
  type MaterialFactory,
} from './materials.ts';
import { createModelBatches, MODEL_RANGE } from './model-batches.ts';
import { createModelMesh } from './model-mesh.ts';
import { createMotionHistory, INSTANCE_FLOATS, MOTION_TILE, VELOCITY_FORMAT } from './motion.ts';
import { createPropShadows, SHADOW_FLOATS } from './prop-shadows.ts';
import { createTextureLoader, type TextureLoader } from './textures.ts';
import { createVisibility, type Visibility, type Wall } from './visibility.ts';

const HDR_FORMAT: GPUTextureFormat = 'rgba16float';
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';
const SAMPLES = 4;
// A cell can contain a ring of eight props, five plants and a tree.
// Instance zero belongs to the building.
const MAX_INSTANCES = 1 + 14 * (Math.ceil((2 * MODEL_RANGE) / CELL) + 3) ** 2;
const BLOOM_LEVELS = 5;

const SHADOW_OFFSET = 56;
const FRAME_FLOATS = SHADOW_OFFSET + SHADOW_FLOATS;
const GRID_SIZE = CHUNK_CELLS * 16;
const CELL_FLOATS = 28;

export type ModelPart = Awaited<ReturnType<typeof createModelMesh>> & { material: Material };

export type LoadedModel = {
  parts: ModelPart[];
  min: Vec3;
  max: Vec3;
};

type Targets = {
  fog: ReturnType<RendererContext['lighting']['createFog']>;
  destroy: () => void;
  width: number;
  height: number;
  color: GPUTextureView;
  depth: GPUTextureView;
  resolve: GPUTextureView;
  shaded: GPUTextureView;
  shadeGroup: GPUBindGroup;
  velocity: GPUTextureView;
  resolvedVelocity: GPUTextureView;
  motionTiles: GPUTextureView;
  tileGroup: GPUBindGroup;
  bloomViews: GPUTextureView[];
  bloomSizes: [number, number][];
  threshold: GPUBindGroup;
  downsample: GPUBindGroup[];
  upsample: GPUBindGroup[];
  composite: GPUBindGroup;
};

type ChunkMesh = {
  circuit?: Float32Array;
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  batches: Batch[];
  walls: Wall[];
  x: number;
  z: number;
};

export type RendererContext = {
  gpu: Gpu;
  textures: TextureLoader;
  createMaterial: MaterialFactory;
  /** Materials and models by their id in the level's catalog. */
  materials: Material[];
  models: LoadedModel[];
  drawModels?: ReturnType<typeof createModelBatches>;
  contacts?: ReturnType<typeof createContacts>;
  propShadows: ReturnType<typeof createPropShadows>;
  lighting: ReturnType<typeof createLighting>;
  settings: {
    /** Blend from the distant light grid to the 3D probe solution. */
    gi: number;
    /** Air density relative to the default haze. */
    volumetrics: number;
    exposure: number;
    bloom: number;
    distortion: number;
    /** Shutter fraction at 60 Hz. Zero disables motion blur. */
    motionBlur: number;
    vignette: number;
    grain: number;
    /** 0 is the final image. 1 bounce light, 2 shadowing, 3 normals, 4 base colour. */
    debug: number;
  };
  chunks: Map<ChunkPlan, ChunkMesh>;
  visibility: Visibility;
  frameBindGroup: GPUBindGroup;
  pipelines: {
    static: GPURenderPipeline;
    dynamic: GPURenderPipeline;
    sky: GPURenderPipeline;
    shade: GPURenderPipeline;
    motionTiles: GPURenderPipeline;
    threshold: GPURenderPipeline;
    downsample: GPURenderPipeline;
    upsample: GPURenderPipeline;
    composite: GPURenderPipeline;
  };
  buffers: {
    frame: GPUBuffer;
    cells: GPUBuffer;
    instances: GPUBuffer;
    post: GPUBuffer[];
  };
  samplers: { linear: GPUSampler };
  targets: Targets | null;
  frameData: Float32Array;
  motion: ReturnType<typeof createMotionHistory>;
  postData: Float32Array;
};

export async function createRenderer(
  canvas: HTMLCanvasElement,
  existing?: Gpu
): Promise<RendererContext> {
  // Fetch the shader sources while the adapter and device are being requested.
  const [gpu, shaders] = await Promise.all([
    existing ?? createGpu(canvas),
    import('./shaders/index.ts'),
  ]);
  const { device } = gpu;
  const postModule = device.createShaderModule({ code: shaders.post });
  const textures = createTextureLoader(device, postModule);

  const frameLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ],
  });
  const materialLayout = createMaterialLayout(device);
  const sceneModule = device.createShaderModule({ code: shaders.scene });
  const sceneTargets = [{ format: HDR_FORMAT }, { format: VELOCITY_FORMAT }];
  const scenePipeline = (singleSided: boolean) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, materialLayout] }),
      vertex: {
        module: sceneModule,
        entryPoint: 'vs',
        buffers: [VERTEX_LAYOUT],
      },
      fragment: {
        module: sceneModule,
        entryPoint: 'fs',
        constants: {
          CELL,
          GRID_SIZE,
          DOOR_HEIGHT,
          DOOR_WIDTH,
          PANEL_HALF_SIZE,
          WING_SPAN: SPAN,
          WALL_HEIGHT,
          WALL_THICKNESS,
        },
        targets: sceneTargets,
      },
      // Scanned models are modelled with open backs, so they draw both sides
      primitive: { cullMode: singleSided ? 'back' : 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    });

  const postPipeline = (entryPoint: string, format: GPUTextureFormat, blend?: GPUBlendState) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: postModule, entryPoint: 'vs' },
      fragment: { module: postModule, entryPoint, targets: [{ format, blend }] },
    });
  const additive: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one' },
    alpha: { srcFactor: 'one', dstFactor: 'one' },
  };

  const uniform = (size: number) =>
    device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  const instances = device.createBuffer({
    size: MAX_INSTANCES * INSTANCE_FLOATS * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const motion = createMotionHistory(MAX_INSTANCES);
  device.queue.writeBuffer(instances, 0, motion.instances, 0, INSTANCE_FLOATS);

  const frame = uniform(FRAME_FLOATS * 4);
  const propShadows = createPropShadows(device, sceneModule, materialLayout, frame);
  const cells = device.createBuffer({
    size: GRID_SIZE * GRID_SIZE * CELL_FLOATS * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const lighting = createLighting(device, sceneModule, frame, cells, propShadows.atlas, GRID_SIZE);
  const frameBindGroup = device.createBindGroup({
    layout: frameLayout,
    entries: [
      { binding: 0, resource: { buffer: frame } },
      { binding: 1, resource: { buffer: cells } },
      { binding: 2, resource: { buffer: instances } },
      { binding: 3, resource: propShadows.atlas },
      { binding: 4, resource: propShadows.sampler },
      { binding: 5, resource: lighting.irradiance },
      { binding: 6, resource: lighting.direction },
      { binding: 7, resource: lighting.sampler },
    ],
  });
  return {
    gpu,
    lighting,
    propShadows,
    textures,
    createMaterial: createMaterialFactory(device, materialLayout, textures),
    materials: [],
    models: [],
    settings: {
      gi: 1,
      volumetrics: 1,
      exposure: 1.7,
      bloom: 0.048,
      distortion: 0.012,
      motionBlur: 0.5,
      vignette: 0.33,
      grain: 0.016,
      debug: 0,
    },
    chunks: new Map(),
    visibility: createVisibility(),
    frameBindGroup,
    pipelines: {
      static: scenePipeline(true),
      dynamic: scenePipeline(false),
      sky: device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, materialLayout] }),
        vertex: { module: sceneModule, entryPoint: 'vsSky' },
        fragment: {
          module: sceneModule,
          entryPoint: 'fsSky',
          constants: { CELL, GRID_SIZE, GARDEN_HEIGHT },
          targets: sceneTargets,
        },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'equal' },
        multisample: { count: SAMPLES },
      }),
      shade: postPipeline('fsShade', HDR_FORMAT),
      motionTiles: postPipeline('fsMotionTiles', VELOCITY_FORMAT),
      threshold: postPipeline('fsThreshold', HDR_FORMAT),
      downsample: postPipeline('fsDownsample', HDR_FORMAT),
      upsample: postPipeline('fsUpsample', HDR_FORMAT, additive),
      composite: postPipeline('fsComposite', gpu.format),
    },
    buffers: {
      frame,
      cells,
      instances,
      // Threshold, each downsample, each upsample, then the composite
      post: Array.from({ length: BLOOM_LEVELS * 2 }, () => uniform(48)),
    },
    samplers: {
      linear: device.createSampler({
        minFilter: 'linear',
        magFilter: 'linear',
        mipmapFilter: 'linear',
      }),
    },
    targets: null,
    frameData: new Float32Array(FRAME_FLOATS),
    motion,
    postData: new Float32Array(12),
  };
}

/** Paths in the catalog are relative to this folder. */
const ASSETS = 'assets/';

const assetUrl = (path: string | undefined) => (path === undefined ? undefined : ASSETS + path);

/** Loads the level's catalog, so that ids in the world's traits index straight into the renderer's lists. */
export async function loadCatalog(
  renderer: RendererContext,
  materials: MaterialDescription[],
  models: ModelDescription[]
) {
  const loadedMaterials = materials.map((description) =>
    renderer.createMaterial({
      ...description,
      color: assetUrl(description.color),
      normal: assetUrl(description.normal),
      roughness: assetUrl(description.roughness),
      ao: assetUrl(description.ao),
      arm: assetUrl(description.arm),
    })
  );
  const loadedModels = models.map((description) => loadModel(renderer, description));
  const [materialsById, modelsById] = await Promise.all([
    Promise.all(loadedMaterials),
    Promise.all(loadedModels),
  ]);
  bindCatalog(renderer, materialsById, modelsById);
}

/** Meshes and materials belong to the device. The draw batches and contact
 * bindings belong to the current renderer and use its frame buffer. */
export function bindCatalog(renderer: RendererContext, materials: Material[], models: LoadedModel[]) {
  renderer.materials = materials;
  renderer.models = models;
  renderer.drawModels = createModelBatches(renderer.models);
  renderer.contacts = createContacts(
    renderer.gpu.device,
    renderer.models,
    renderer.buffers.frame,
    HDR_FORMAT,
    DEPTH_FORMAT,
    SAMPLES,
    MAX_INSTANCES
  );
}

async function loadModel(
  renderer: RendererContext,
  description: ModelDescription
): Promise<LoadedModel> {
  const { device } = renderer.gpu;
  const gltf = await loadGltf(ASSETS + description.url, description.nodes);
  const parts: ModelPart[] = [];
  for (const primitive of gltf.primitives) {
    // Glass needs a pass of its own, which does not exist yet
    if (primitive.material.blend) continue;
    const [r, g, b] = primitive.material.tint;
    const material = await renderer.createMaterial({
      color: primitive.material.color ?? undefined,
      normal: primitive.material.normal ?? undefined,
      arm: primitive.material.arm ?? undefined,
      tint: [r, g, b],
      roughnessFactor: primitive.material.roughness,
      metallic: primitive.material.metallic,
      cutout: primitive.material.cutout,
    });
    const mesh = await createModelMesh(device, primitive);
    parts.push({ ...mesh, material });
  }
  return { parts, min: gltf.min, max: gltf.max };
}

// A rolling light grid, indexed by world cell coordinates modulo the grid width.
// Only rewrite rows when loading or switching the circuit that reaches this chunk.
function writeLights(
  renderer: RendererContext,
  plan: ChunkPlan,
  x: number,
  z: number,
  circuit?: Float32Array
) {
  const { device } = renderer.gpu;
  const wrap = (v: number) => ((v % GRID_SIZE) + GRID_SIZE) % GRID_SIZE;
  const row = new Float32Array(CHUNK_CELLS * CELL_FLOATS);
  const packed = new Uint32Array(row.buffer);
  const channel = (value: number) => Math.round(255 * Math.max(0, Math.min(1, value)));
  const albedo = (id: number) => {
    const [r, g, b] = renderer.materials[id]!.average;
    return channel(r) | (channel(g) << 8) | (channel(b) << 16);
  };
  for (let j = 0; j < CHUNK_CELLS; j++) {
    for (let i = 0; i < CHUNK_CELLS; i++) {
      const index = j * CHUNK_CELLS + i;
      const cell = plan.cells[index]!;
      const at = i * CELL_FLOATS;
      row.set(plan.ambient.subarray(index * 4, index * 4 + 3), at);
      if (plan.reserveBounce) row.set(plan.reserveBounce.subarray(index * 4, index * 4 + 3), at + 12);
      row[at + 15] = cell.reserve ?? 0;
      if (circuit) row.set(circuit.subarray(index * 4, index * 4 + 4), at + 16);
      const ramp = cell.descent;
      row.set(ramp ? [ramp.x, ramp.z, ramp.depth, ramp.steps] : [0, 0, 0, 0], at + 20);
      packed[at + 24] = cell.floor ? albedo(materialId(cell.floor)) : 0;
      packed[at + 25] = albedo(materialId(cell.wall));
      packed[at + 26] = albedo(materialId(cell.ceiling));
      row[at + 27] = cell.wear;
      row[at + 3] = cell.height;
      const color = lightColor(cell.hue);
      const energy = PANEL_RADIANCE * cell.intensity;
      row.set(
        [
          color[0] * energy,
          color[1] * energy,
          color[2] * energy,
          cell.light,
          cell.east,
          cell.north,
          cell.pillar ? (cell.height === HALL_HEIGHT ? HALL_COLUMN : PILLAR_HALF_SIZE) : 0,
          1 - Math.exp(-0.4 * plan.ambient[index * 4 + 3]!),
        ],
        at + 4
      );
    }
    const offset = wrap(z * CHUNK_CELLS + j) * GRID_SIZE + wrap(x * CHUNK_CELLS);
    device.queue.writeBuffer(renderer.buffers.cells, offset * CELL_FLOATS * 4, row);
  }
}

function loadChunk(renderer: RendererContext, plan: ChunkPlan, x: number, z: number): ChunkMesh {
  const { device } = renderer.gpu;
  const mesh = buildChunkMesh(x, z, plan, (id) => renderer.materials[id]!.tile);
  function upload(data: Float32Array | Uint32Array, usage: number) {
    const buffer = device.createBuffer({
      size: data.byteLength,
      usage: usage | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }
  return {
    vertexBuffer: upload(mesh.vertices, GPUBufferUsage.VERTEX),
    indexBuffer: upload(mesh.indices, GPUBufferUsage.INDEX),
    batches: mesh.batches,
    walls: mesh.walls,
    x: (x + 0.5) * CHUNK_SIZE,
    z: (z + 0.5) * CHUNK_SIZE,
  };
}

function syncChunks(renderer: RendererContext, world: World, activeCircuit: number) {
  const loaded = new Set<ChunkPlan>();
  world.query(R(Chunk, ChunkCells)).each((chunk, plan) => {
    loaded.add(plan);
    let mesh = renderer.chunks.get(plan);
    const circuit = plan.circuits?.get(activeCircuit);
    if (!mesh || mesh.circuit !== circuit) {
      renderer.lighting.invalidate();
      writeLights(renderer, plan, chunk.x, chunk.z, circuit);
      if (!mesh) {
        mesh = loadChunk(renderer, plan, chunk.x, chunk.z);
        renderer.chunks.set(plan, mesh);
      }
      mesh.circuit = circuit;
    }
  });
  for (const [plan, mesh] of renderer.chunks) {
    if (loaded.has(plan)) continue;
    mesh.vertexBuffer.destroy();
    mesh.indexBuffer.destroy();
    renderer.chunks.delete(plan);
  }
}

export function createTargets(renderer: RendererContext, width: number, height: number): Targets {
  const { device } = renderer.gpu;
  const { pipelines, buffers, samplers } = renderer;
  const attachment = GPUTextureUsage.RENDER_ATTACHMENT;
  const textures: GPUTexture[] = [];
  function texture(descriptor: GPUTextureDescriptor) {
    const target = device.createTexture(descriptor);
    textures.push(target);
    return target;
  }
  const multisampled = (format: GPUTextureFormat) =>
    texture({
      size: [width, height],
      format,
      sampleCount: SAMPLES,
      usage: attachment,
    }).createView();
  const resolved = (format: GPUTextureFormat, divisor = 1) =>
    texture({
      size: [Math.ceil(width / divisor), Math.ceil(height / divisor)],
      format,
      usage: attachment | GPUTextureUsage.TEXTURE_BINDING,
    }).createView();
  const resolve = resolved(HDR_FORMAT);
  const fog = renderer.lighting.createFog(width, height);
  const shaded = resolved(HDR_FORMAT);
  const postBuffer = buffers.post[BLOOM_LEVELS * 2 - 1]!;
  const shadeGroup = device.createBindGroup({
    layout: pipelines.shade.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: postBuffer } },
      { binding: 1, resource: resolve },
      { binding: 2, resource: samplers.linear },
      { binding: 6, resource: fog.view },
    ],
  });
  const resolvedVelocity = resolved(VELOCITY_FORMAT);
  const motionTiles = resolved(VELOCITY_FORMAT, MOTION_TILE);
  const tileGroup = device.createBindGroup({
    layout: pipelines.motionTiles.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: postBuffer } },
      { binding: 4, resource: resolvedVelocity },
    ],
  });

  const bloomSizes: [number, number][] = [];
  for (let level = 0; level < BLOOM_LEVELS; level++) {
    bloomSizes.push([Math.max(1, width >> (level + 1)), Math.max(1, height >> (level + 1))]);
  }
  const bloom = texture({
    size: bloomSizes[0]!,
    format: HDR_FORMAT,
    mipLevelCount: BLOOM_LEVELS,
    usage: attachment | GPUTextureUsage.TEXTURE_BINDING,
  });
  const bloomViews = bloomSizes.map((_, level) =>
    bloom.createView({ baseMipLevel: level, mipLevelCount: 1 })
  );

  const texel = new Float32Array(12);
  const group = (
    pipeline: GPURenderPipeline,
    buffer: GPUBuffer,
    source: GPUTextureView,
    from: [number, number]
  ) => {
    texel.set([1 / from[0], 1 / from[1], 1 / width, 1 / height]);
    device.queue.writeBuffer(buffer, 0, texel);
    return device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer } },
        { binding: 1, resource: source },
        { binding: 2, resource: samplers.linear },
      ],
    });
  };

  const threshold = group(pipelines.threshold, buffers.post[0]!, shaded, [width, height]);
  const downsample: GPUBindGroup[] = [];
  const upsample: GPUBindGroup[] = [];
  for (let level = 1; level < BLOOM_LEVELS; level++) {
    downsample.push(
      group(
        pipelines.downsample,
        buffers.post[level]!,
        bloomViews[level - 1]!,
        bloomSizes[level - 1]!
      )
    );
  }
  for (let level = BLOOM_LEVELS - 2; level >= 0; level--) {
    upsample.push(
      group(
        pipelines.upsample,
        buffers.post[BLOOM_LEVELS + level]!,
        bloomViews[level + 1]!,
        bloomSizes[level + 1]!
      )
    );
  }
  const composite = device.createBindGroup({
    layout: pipelines.composite.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: postBuffer } },
      { binding: 1, resource: shaded },
      { binding: 2, resource: samplers.linear },
      { binding: 3, resource: bloomViews[0]! },
      { binding: 4, resource: resolvedVelocity },
      { binding: 5, resource: motionTiles },
    ],
  });

  return {
    fog,
    destroy() {
      fog.destroy();
      for (const target of textures) target.destroy();
    },
    width,
    height,
    color: multisampled(HDR_FORMAT),
    depth: multisampled(DEPTH_FORMAT),
    velocity: multisampled(VELOCITY_FORMAT),
    shaded,
    shadeGroup,
    resolvedVelocity,
    motionTiles,
    tileGroup,
    resolve,
    bloomViews,
    bloomSizes,
    threshold,
    downsample,
    upsample,
    composite,
  };
}

const _cameraPosition = vec3.create();

export function drawFrame(renderer: RendererContext, world: World) {
  const { gpu, pipelines, buffers, settings } = renderer;
  const { device, canvas } = gpu;
  if (canvas.width === 0 || canvas.height === 0) return;

  const resized =
    !renderer.targets ||
    renderer.targets.width !== canvas.width ||
    renderer.targets.height !== canvas.height;
  if (resized) {
    renderer.targets?.destroy();
    renderer.targets = createTargets(renderer, canvas.width, canvas.height);
  }
  const targets = renderer.targets!;

  const view = world.get(View)!;
  const dream = world.get(Dream)!;
  const time = world.get(Time)!;
  vec3.copy(_cameraPosition, view.position);

  const frame = renderer.frameData;
  const dx = _cameraPosition[0] - frame[16]!;
  const dy = _cameraPosition[1] - frame[17]!;
  const dz = _cameraPosition[2] - frame[18]!;
  // The fourth row of a perspective view-projection is the camera's forward axis.
  const vp = view.viewProjection;
  const facing = vp[3]! * frame[3]! + vp[7]! * frame[7]! + vp[11]! * frame[11]!;
  const cut = resized || dx * dx + dy * dy + dz * dz > 1 || facing < 0.8;
  const shutter = renderer.motion.begin(time.current, settings.debug ? 0 : settings.motionBlur, cut);
  frame.copyWithin(24, 0, 16);
  frame.set([frame[19]!, frame[22]!, targets.width, targets.height], 40);
  frame.set(view.viewProjection as Mat4, 0);
  frame.set([_cameraPosition[0], _cameraPosition[1], _cameraPosition[2], time.elapsed], 16);
  frame.set([dream.breath, settings.debug, dream.depth, shutter], 20);
  frame[44] = dream.forgetting;
  frame[45] = Math.max(0, dream.forgetting - dream.trace);
  const cycle = world.get(DoorCycle)!;
  frame[46] = cycle.locked ? 1 : cycle.power;
  frame[47] = cycle.locked ? cycle.power : 1;
  const outage = world.get(Outage)!;
  frame[48] = 1 - outage.power;
  frame[49] = cycle.spill;
  frame[50] = Math.min(1, Math.max(0, settings.gi));
  frame[51] = settings.debug ? 0 : Math.max(0, settings.volumetrics);
  frame[54] = FOG_RANGE;
  frame[55] = -MAX_DROP;
  syncChunks(renderer, world, outage.circuit);

  // Reject offscreen chunks before projecting their walls. Use the current
  // meshes so removed walls disappear as soon as a chunk regrows.
  const { visibility } = renderer;
  visibility.begin(view.position, vp, world.get(Camera)!.near);
  const half = CHUNK_SIZE / 2 + CHUNK_OVERHANG;
  const halfHeight = (HALL_HEIGHT + CHUNK_OVERHANG + MAX_DROP) / 2;
  const visibleChunk = (mesh: ChunkMesh) =>
    visibility.visible(mesh.x, halfHeight - MAX_DROP, mesh.z, half, halfHeight, half);
  const nearby: ChunkMesh[] = [];
  for (const mesh of renderer.chunks.values()) {
    const dx = mesh.x - _cameraPosition[0];
    const dz = mesh.z - _cameraPosition[2];
    if (dx * dx + dz * dz > 55 * 55) continue;
    if (visibleChunk(mesh)) nearby.push(mesh);
  }
  for (const mesh of nearby) visibility.addWalls(mesh.walls);

  const post = renderer.postData;
  post.set(
    [
      1 / targets.width,
      1 / targets.height,
      settings.debug ? 0 : (2 * Math.tan(view.fov / 2)) / targets.height,
      frame[51] ? FOG_RANGE : 0,
    ],
    0
  );
  const fade = dream.wake * dream.wake * (3 - 2 * dream.wake);
  post.set([settings.exposure, settings.bloom, time.elapsed, fade], 4);
  post.set(
    [settings.distortion, shutter > 0 ? MOTION_TILE : 0, settings.vignette, settings.grain],
    8
  );
  device.queue.writeBuffer(buffers.post[BLOOM_LEVELS * 2 - 1]!, 0, post);

  const encoder = device.createCommandEncoder();
  frame.set(
    renderer.propShadows.draw(
      encoder,
      world,
      renderer.models,
      _cameraPosition[0],
      _cameraPosition[2],
      frame[22]!
    ),
    SHADOW_OFFSET
  );
  if (frame[50] || frame[51]) {
    const origin = renderer.lighting.update(
      encoder,
      frame[16]!,
      frame[18]!,
      frame[47]!,
      frame[48]!,
      frame[22]!
    );
    frame.set(origin, 52);
  }
  device.queue.writeBuffer(buffers.frame, 0, frame);
  if (frame[51]! > 0) targets.fog.draw(encoder);

  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: targets.color,
        resolveTarget: targets.resolve,
        clearValue: [0, 0, 0, 1],
        loadOp: 'clear',
        storeOp: 'discard',
      },
      {
        view: targets.velocity,
        resolveTarget: targets.resolvedVelocity,
        clearValue: [0, 0, 0, 0],
        loadOp: 'clear',
        storeOp: 'discard',
      },
    ],
    depthStencilAttachment: {
      view: targets.depth,
      depthClearValue: 1,
      depthLoadOp: 'clear',
      depthStoreOp: 'discard',
    },
  });
  pass.setBindGroup(0, renderer.frameBindGroup);
  pass.setPipeline(pipelines.static);
  for (const mesh of nearby) {
    if (!visibleChunk(mesh)) continue;
    pass.setVertexBuffer(0, mesh.vertexBuffer);
    pass.setIndexBuffer(mesh.indexBuffer, 'uint32');
    for (const batch of mesh.batches) {
      pass.setBindGroup(1, renderer.materials[batch.material]!.bindGroup);
      pass.drawIndexed(batch.indexCount, 1, batch.firstIndex);
    }
  }
  pass.setPipeline(pipelines.dynamic);
  const count = renderer.drawModels?.(renderer, world, pass) ?? 0;
  if (count)
    device.queue.writeBuffer(
      buffers.instances,
      INSTANCE_FLOATS * 4,
      renderer.motion.instances,
      INSTANCE_FLOATS,
      count * INSTANCE_FLOATS
    );
  // Draw at the clear depth, after opaque surfaces and alpha-tested leaves.
  if (!settings.debug) {
    pass.setPipeline(pipelines.sky);
    pass.setBindGroup(1, renderer.materials[0]!.bindGroup);
    drawFullscreen(pass);
  }
  renderer.contacts?.draw(pass);
  pass.end();

  const screen = (
    target: GPUTextureView,
    pipeline: GPURenderPipeline,
    bindGroup: GPUBindGroup,
    load = false
  ) => {
    const screenPass = encoder.beginRenderPass({
      colorAttachments: [{ view: target, loadOp: load ? 'load' : 'clear', storeOp: 'store' }],
    });
    screenPass.setPipeline(pipeline);
    screenPass.setBindGroup(0, bindGroup);
    drawFullscreen(screenPass);
    screenPass.end();
  };

  screen(targets.shaded, pipelines.shade, targets.shadeGroup);
  if (shutter > 0) screen(targets.motionTiles, pipelines.motionTiles, targets.tileGroup);
  screen(targets.bloomViews[0]!, pipelines.threshold, targets.threshold);
  for (let level = 1; level < BLOOM_LEVELS; level++) {
    screen(targets.bloomViews[level]!, pipelines.downsample, targets.downsample[level - 1]!);
  }
  for (let level = BLOOM_LEVELS - 2, i = 0; level >= 0; level--, i++) {
    screen(targets.bloomViews[level]!, pipelines.upsample, targets.upsample[i]!, true);
  }
  screen(gpu.context.getCurrentTexture().createView(), pipelines.composite, targets.composite);

  device.queue.submit([encoder.finish()]);
}
