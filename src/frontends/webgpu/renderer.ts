import type { UpscalerCore } from '../../../vendor/upscaler/index.ts';
import { R, Self, type Entity, type World } from 'koota';
import { vec3, type Mat4, type Vec3 } from 'math';
import { IsActive, View } from '../../camera/traits.ts';
import { ENTRY, openFraction, thresholdPosition, YELLOW } from '../../level/bedroom.ts';
import { Dream } from '../../dream/traits.ts';
import {
  MODELS,
  PANEL_RADIANCE,
  materialId,
  modelId,
  type MaterialDescription,
  type ModelDescription,
} from '../../level/catalog.ts';
import { type Layout, SPAN } from '../../level/layout.ts';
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
import { BULB_HEIGHT } from '../../level/lamps.ts';
import {
  Bedroom,
  Chroma,
  Chunk,
  ChunkCells,
  type ChunkPlan,
  DoorCycle,
  FloorLamp,
  Model,
  FloorPlan,
  Revelation,
  Outage,
} from '../../level/traits.ts';
import { WorldMatrix } from '../../spatial/traits.ts';
import { Time } from '../../time/traits.ts';
import { createDome } from './dome/dome.ts';
import { createFigure } from './figure.ts';
import { createContacts } from './contact.ts';
import { CHUNK_OVERHANG, buildChunkMesh, type Batch } from './geometry.ts';
import { loadGltf } from './gltf.ts';
import { createGpu, drawFullscreen, VERTEX_LAYOUT, type Gpu } from './gpu.ts';
import { leafHinges } from './leaf-hinges.ts';
import { createLighting, FOG_RANGE } from './lighting.ts';
import { createLampTracker, type LampTracker } from './lamp-tracker.ts';
import { createLampShadows, SHADOWED_LAMPS } from './lamp-shadows.ts';
import { createLightLists } from './light-lists.ts';
import {
  createMaterialFactory,
  createMaterialLayout,
  type Material,
  type MaterialFactory,
} from './materials.ts';
import { createModelBatches, MODEL_RANGE } from './model-batches.ts';
import { createModelMesh } from './model-mesh.ts';
import {
  createMotionHistory,
  INSTANCE_FLOATS,
  MOTION_STEP,
  MOTION_TILE,
  VELOCITY_FORMAT,
} from './motion.ts';
import { createPropShadows, SHADOW_FLOATS } from './prop-shadows.ts';
import { getRenderSize, pickQuality, type Quality } from './quality.ts';
import { createTelevision } from './television.ts';
import { createTextureLoader, type TextureLoader, type Track } from './textures.ts';
import { createTextureStream } from './texture-stream.ts';
import { createVisibility, type Visibility, type Wall } from './visibility.ts';

const HDR_FORMAT: GPUTextureFormat = 'rgba16float';
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';
const VIEW_DEPTH_FORMAT: GPUTextureFormat = 'r16float';
// A cell can contain a ring of eight props, five plants and a tree.
// Instance zero belongs to the building.
const MAX_INSTANCES = 1 + 14 * (Math.ceil((2 * MODEL_RANGE) / CELL) + 3) ** 2;
const BLOOM_LEVELS = 5;
const COMPOSITE = BLOOM_LEVELS * 2 - 1;
const MOTE_GRID = 5;
const MOTES_PER_CELL = 16;

const JITTER_OFFSET = 56;
const CHROMA_OFFSET = 60;
const TV_OFFSET = 64;
const SHADOW_OFFSET = TV_OFFSET + 12;
const LAMP_OFFSET = SHADOW_OFFSET + SHADOW_FLOATS;
/** The parts of a floor lamp that shine, by the names of their materials. */
const LAMP_PATTERNS: Record<string, 10 | 11 | undefined> = { shade: 10, bulb: 11 };
/** Floor lamps that light the scene at once, the nearest ones. Keep in step with scene.wgsl. */
const LAMPS = 6;
const HOME_OFFSET = LAMP_OFFSET + LAMPS * 12;
const FRAME_FLOATS = HOME_OFFSET + 12;
// The shaders wrap a cell onto the grid with a mask, so its width must be a power of two.
const GRID_SIZE = CHUNK_CELLS * 16;
if (GRID_SIZE & (GRID_SIZE - 1)) throw new Error('The light grid must be a power of two across.');
const CELL_FLOATS = 28;
const POST_FLOATS = 16;

export type ModelPart = Awaited<ReturnType<typeof createModelMesh>> & {
  material: Material;
  /** The shade or the bulb of a lamp, which stands in no way of its own light. */
  shines: boolean;
};

export type LoadedModel = {
  parts: ModelPart[];
  min: Vec3;
  max: Vec3;
  /** For a lamp, the light that comes through its shade. */
  glow?: Vec3;
};

type Targets = {
  fog: ReturnType<RendererContext['lighting']['createFog']>;
  destroy: () => void;
  /** The size of the canvas. */
  width: number;
  height: number;
  /** The size the scene is drawn and shaded at. Smaller than the canvas when upscaling. */
  renderWidth: number;
  renderHeight: number;
  ratio: number;
  /** The multisampled colour and velocity, on a tier that has them. */
  color?: GPUTextureView;
  multisampledVelocity?: GPUTextureView;
  depth: GPUTextureView;
  resolve: GPUTextureView;
  /** Linear view depth in one channel, for the passes that read it many times a pixel. */
  viewDepth: GPUTextureView;
  viewDepthGroup: GPUBindGroup;
  shaded: GPUTextureView;
  /** What the upscaler reads, and the bindings that show its output. */
  upscaled?: {
    color: GPUTexture;
    /** Only the temporal path reads depth and motion. */
    depth?: GPUTexture;
    velocity?: GPUTexture;
    threshold: GPUBindGroup;
    composite: GPUBindGroup;
  };
  shadeGroup: GPUBindGroup;
  exposureGroup: GPUBindGroup;
  resolvedVelocity: GPUTextureView;
  /** The longest motion in each block of pixels, then in each tile of blocks. */
  motionQuads: GPUTextureView;
  quadGroup: GPUBindGroup;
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
  /** Its place in the grid of chunks. */
  chunk: readonly [number, number];
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  batches: Batch[];
  walls: Wall[];
  x: number;
  z: number;
};

export type RendererContext = {
  gpu: Gpu;
  quality: Quality;
  /** Multisampling of the scene pass. */
  samples: number;
  /** Brings the frame up to the display size, on a tier that draws below it. */
  upscaler?: UpscalerCore;
  /** Index into the tier's steps. Written by the resolution governor. */
  step: number;
  textures: TextureLoader;
  television: ReturnType<typeof createTelevision>;
  createMaterial: MaterialFactory;
  /** Materials and models by their id in the level's catalog. */
  materials: Material[];
  models: LoadedModel[];
  drawModels?: ReturnType<typeof createModelBatches>;
  contacts?: ReturnType<typeof createContacts>;
  figure: ReturnType<typeof createFigure>;
  dome: ReturnType<typeof createDome>;
  propShadows: ReturnType<typeof createPropShadows>;
  lighting: ReturnType<typeof createLighting>;
  /** The panels that light each cell and the walls in their way, worked out as chunks load. */
  lightLists: ReturnType<typeof createLightLists>;
  /** The floor lamps around the camera, and whether one is moving. */
  lamps: LampTracker;
  lampShadows: ReturnType<typeof createLampShadows>;
  settings: {
    /** Blend from the distant light grid to the 3D probe solution. */
    gi: number;
    /** With the surface cache, how much of the bounced light comes back near the entrance. */
    bounce: number;
    /** The share of it that is lost by the deepest rooms. */
    mood: number;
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
  /** Binds the frame's buffers again, after one of them has been replaced. */
  bindFrame: () => GPUBindGroup;
  pipelines: {
    static: GPURenderPipeline;
    dynamic: GPURenderPipeline;
    sky: GPURenderPipeline;
    motes: GPURenderPipeline;
    viewDepth: GPURenderPipeline;
    shade: GPURenderPipeline;
    adaptExposure: GPUComputePipeline;
    motionQuads: GPURenderPipeline;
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
  /** Last frame's view-projection without its jitter. */
  previousView: Float32Array;
  motion: ReturnType<typeof createMotionHistory>;
  postData: Float32Array;
};

export async function createRenderer(
  canvas: HTMLCanvasElement,
  existing?: Gpu,
  quality = pickQuality()
): Promise<RendererContext> {
  // Fetch the shader sources while the adapter and device are being requested.
  // Only a tier that keeps its textures in blocks downloads the encoder.
  const [gpu, shaders, compression] = await Promise.all([
    existing ?? createGpu(canvas),
    import('./shaders/index.ts'),
    quality.compressTextures
      ? import('./compression.ts').catch((error: unknown) => {
          console.warn('The texture encoder is unavailable. Keeping textures as decoded.', error);
        })
      : undefined,
  ]);
  const { device } = gpu;
  const postModule = device.createShaderModule({ code: shaders.post });
  const compress =
    compression && compression.canCompress(device) ? compression.createCompressor(device) : undefined;
  const textures = createTextureLoader(device, postModule, {
    small: (url) => url.replace(ASSETS, `${ASSETS}small/`),
    decodes: quality.textureDecodes,
    compress,
    // Full-size images in blocks are made by a worker, as the chunks that use them load.
    stream: compress && quality.sharpTextures === 'nearby' ? createTextureStream() : undefined,
  });
  // Only a tier that draws below the display size downloads the upscaler. It compiles
  // its passes in the background. Until it is ready, or if it never is, the smaller
  // frame is stretched to the display as it is.
  let upscaler: UpscalerCore | undefined;
  if (quality.steps.length) {
    try {
      const { UpscalerCore } = await import('../../../vendor/upscaler/index.ts');
      if (UpscalerCore.isSupported(device)) {
        // Motion is stored as a fraction of the screen, with y down.
        upscaler = new UpscalerCore({
          device,
          motionScale: [1, 1],
          displayPasses: quality.displayPasses,
        });
        upscaler.settings.sharpness = 0.5;
      }
    } catch (error) {
      console.warn('The upscaler is unavailable. Stretching the frame instead.', error);
    }
  }
  const { samples } = quality;
  const multisample = { count: samples };

  const frameLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'read-only-storage' },
      },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 11, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 13, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      {
        binding: 17,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'depth', viewDimension: 'cube-array' },
      },
      { binding: 18, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'non-filtering' } },
    ],
  });
  const materialLayout = createMaterialLayout(device);
  const sceneModule = device.createShaderModule({ code: shaders.scene });
  const sceneTargets = [{ format: HDR_FORMAT }, { format: VELOCITY_FORMAT }];
  const lightConstants = {
    CELL,
    GRID_SIZE,
    DOOR_HEIGHT,
    DOOR_WIDTH,
    PANEL_HALF_SIZE,
    WALL_HEIGHT,
    WALL_THICKNESS,
  };
  const surfaceConstants = {
    ...lightConstants,
    PILLAR_HALF_SIZE,
    HALL_COLUMN,
    SURFACE_CACHE: Number(!!quality.surfaceCache),
  };
  const scenePipeline = (singleSided: boolean) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, materialLayout] }),
      vertex: {
        module: sceneModule,
        entryPoint: 'vs',
        constants: { CELL, GRID_SIZE },
        buffers: [VERTEX_LAYOUT],
      },
      fragment: {
        module: sceneModule,
        entryPoint: 'fs',
        constants: {
          ...surfaceConstants,
          WING_SPAN: SPAN,
          BLOCKER_TAPS: quality.blockerTaps,
          FILTER_TAPS: quality.filterTaps,
        },
        targets: sceneTargets,
      },
      // Scanned models are modelled with open backs, so they draw both sides
      primitive: { cullMode: singleSided ? 'back' : 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
      multisample,
    });

  const postPipeline = (
    entryPoint: string,
    format: GPUTextureFormat,
    blend?: GPUBlendState,
    constants?: Record<string, number>
  ) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: postModule, entryPoint: 'vs' },
      fragment: { module: postModule, entryPoint, constants, targets: [{ format, blend }] },
    });
  const additive: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one' },
    alpha: { srcFactor: 'one', dstFactor: 'one' },
  };

  const uniform = (size: number, extraUsage = 0) =>
    device.createBuffer({
      size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST | extraUsage,
    });

  const instances = device.createBuffer({
    size: MAX_INSTANCES * INSTANCE_FLOATS * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const motion = createMotionHistory(MAX_INSTANCES);
  device.queue.writeBuffer(instances, 0, motion.instances, 0, INSTANCE_FLOATS);

  const frame = uniform(FRAME_FLOATS * 4);
  const propShadows = createPropShadows(device, sceneModule, shaders.cover, materialLayout, frame);
  const lampShadows = createLampShadows(
    device,
    sceneModule,
    materialLayout,
    frame,
    quality.lampShadows
  );
  const nearest = device.createSampler();
  const cells = device.createBuffer({
    size: GRID_SIZE * GRID_SIZE * CELL_FLOATS * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const lighting = createLighting(
    device,
    sceneModule,
    frame,
    cells,
    propShadows.atlas,
    lampShadows.view,
    propShadows.sampler,
    GRID_SIZE,
    quality.fogSlices,
    quality.surfaceCache
  );
  const lightLists = createLightLists(device, GRID_SIZE);
  const television = createTelevision(device);
  const bindFrame = () =>
    device.createBindGroup({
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
        { binding: 11, resource: { buffer: lightLists.buffer } },
        { binding: 12, resource: propShadows.cover },
        { binding: 13, resource: television.texture.createView() },
        { binding: 17, resource: lampShadows.view },
        { binding: 18, resource: nearest },
      ],
    });
  return {
    gpu,
    quality,
    samples,
    upscaler,
    step: quality.step,
    lighting,
    lightLists,
    lamps: createLampTracker(),
    lampShadows,
    propShadows,
    dome: createDome({
      device,
      quality,
      color: HDR_FORMAT,
      velocity: VELOCITY_FORMAT,
      depth: DEPTH_FORMAT,
    }),
    figure: createFigure({
      device,
      quality,
      frameLayout,
      constants: surfaceConstants,
      color: HDR_FORMAT,
      velocity: VELOCITY_FORMAT,
      depth: DEPTH_FORMAT,
    }),
    television,
    textures,
    createMaterial: createMaterialFactory(device, materialLayout, textures, quality.anisotropy),
    materials: [],
    models: [],
    settings: {
      gi: 1,
      bounce: 1.4,
      mood: 0.75,
      volumetrics: 1,
      exposure: 1.7,
      bloom: 0.048,
      distortion: 0.012,
      motionBlur: quality.motionBlur,
      vignette: 0.33,
      grain: 0.016,
      debug: 0,
    },
    chunks: new Map(),
    visibility: createVisibility(),
    frameBindGroup: bindFrame(),
    bindFrame,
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
        multisample,
      }),
      motes: device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
        vertex: {
          module: sceneModule,
          entryPoint: 'vsMote',
          constants: { CELL, GRID_SIZE, WING_SPAN: SPAN, MOTE_GRID },
        },
        fragment: {
          module: sceneModule,
          entryPoint: 'fsMote',
          constants: lightConstants,
          // Leave the underlying surface's depth and motion intact.
          targets: [
            {
              format: HDR_FORMAT,
              blend: additive,
              writeMask: GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE,
            },
            { format: VELOCITY_FORMAT, writeMask: 0 },
          ],
        },
        primitive: { topology: 'triangle-strip' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
        multisample,
      }),
      viewDepth: postPipeline('fsViewDepth', VIEW_DEPTH_FORMAT),
      shade: postPipeline('fsShade', HDR_FORMAT, undefined, {
        CONTACT_TAPS: quality.contactTaps,
      }),
      adaptExposure: device.createComputePipeline({
        layout: 'auto',
        compute: { module: postModule, entryPoint: 'adaptExposure' },
      }),
      motionQuads: postPipeline('fsMotionQuads', VELOCITY_FORMAT),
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
      post: Array.from({ length: COMPOSITE + 1 }, (_, i) =>
        uniform(POST_FLOATS * 4, i === COMPOSITE ? GPUBufferUsage.STORAGE : 0)
      ),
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
    previousView: new Float32Array(16),
    motion,
    // The GPU keeps the last two floats (meter and adaptation) across frames and resizes.
    postData: new Float32Array(POST_FLOATS - 2),
  };
}

/** Paths in the catalog are relative to this folder. */
const ASSETS = 'assets/';

const assetUrl = (path: string | undefined) => (path === undefined ? undefined : ASSETS + path);

/** Loads the level's catalog, so that ids in the world's traits index straight into the renderer's lists. */
export async function loadCatalog(
  renderer: RendererContext,
  materials: MaterialDescription[],
  models: ModelDescription[],
  track: Track = (work) => work
) {
  renderer.textures.track = track;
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
  const loadedModels = models.map((description) => loadModel(renderer, description, track));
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
    renderer.samples,
    MAX_INSTANCES
  );
}

async function loadModel(
  renderer: RendererContext,
  description: ModelDescription,
  track: Track
): Promise<LoadedModel> {
  const { device } = renderer.gpu;
  const gltf = await track(loadGltf(ASSETS + description.url, description.nodes));
  const parts: ModelPart[] = [];
  for (const primitive of gltf.primitives) {
    // Glass needs a pass of its own, which does not exist yet
    if (primitive.material.blend) continue;
    const { lamp } = description;
    const pattern =
      description === MODELS.bedroom
        ? primitive.material.name === 'Rain'
          ? 14
          : 13
        : description === MODELS.bedroomDoor
          ? 15
          : lamp && LAMP_PATTERNS[primitive.material.name ?? ''];
    const [r, g, b] =
      lamp && pattern === 10 ? lamp.shade : (description.tint ?? primitive.material.tint);
    const material = await renderer.createMaterial({
      hinges:
        description === MODELS.tree && primitive.material.name === 'pachira_aquatica_01_leaves'
          ? leafHinges(primitive.vertices, primitive.indices)
          : undefined,
      color: primitive.material.color ?? undefined,
      normal: primitive.material.normal ?? undefined,
      arm: primitive.material.arm ?? undefined,
      tint: [r, g, b],
      roughnessFactor: primitive.material.roughness,
      metallic: primitive.material.metallic,
      cutout: primitive.material.cutout,
      pattern,
    });
    const mesh = await createModelMesh(device, primitive);
    parts.push({ ...mesh, material, shines: !!pattern });
  }
  return { parts, min: gltf.min, max: gltf.max, glow: description.lamp?.glow };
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
      // Store the breeze flag in the spare high byte of the floor colour.
      packed[at + 24] = cell.floor ? albedo(materialId(cell.floor)) | (cell.breeze ? 1 << 24 : 0) : 0;
      // And in the wall's, whether its lamp hangs on a room circuit, active or not.
      packed[at + 25] = albedo(materialId(cell.wall)) | (cell.circuit ? 1 << 24 : 0);
      packed[at + 26] = albedo(materialId(cell.ceiling));
      row[at + 27] = cell.wear;
      row[at + 3] = cell.height;
      const pillar = cell.pillar ? (cell.height === HALL_HEIGHT ? HALL_COLUMN : PILLAR_HALF_SIZE) : 0;
      renderer.lightLists.set(
        x * CHUNK_CELLS + i,
        z * CHUNK_CELLS + j,
        cell.east,
        cell.north,
        pillar,
        cell.height,
        cell.light
      );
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
          pillar,
          1 - Math.exp(-0.4 * plan.ambient[index * 4 + 3]!),
        ],
        at + 4
      );
    }
    const offset = wrap(z * CHUNK_CELLS + j) * GRID_SIZE + wrap(x * CHUNK_CELLS);
    device.queue.writeBuffer(renderer.buffers.cells, offset * CELL_FLOATS * 4, row);
  }
}

function loadChunk(
  renderer: RendererContext,
  plan: ChunkPlan,
  x: number,
  z: number,
  layout: Layout
): ChunkMesh {
  const { device } = renderer.gpu;
  const mesh = buildChunkMesh(x, z, plan, (id) => renderer.materials[id]!.tile, layout);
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
    chunk: [x, z],
    x: (x + 0.5) * CHUNK_SIZE,
    z: (z + 0.5) * CHUNK_SIZE,
  };
}

/**
 * Writes the floor lamps nearest the camera into the frame, and hands them on to the bounced
 * light. One further off comes up slowly.
 */
function gatherLamps({ frameData, lamps, models }: RendererContext, world: World) {
  const near: { entity: Entity; bulb: Vec3; axis: Vec3; glow: Vec3; distance: number }[] = [];
  world.query(R(WorldMatrix, Model), FloorLamp, Self).each(({ value: m }, model, entity) => {
    // It gives no light until its model has loaded.
    const glow = models[model.id]?.glow;
    if (!glow) return;
    const axis: Vec3 = [m.at(4), m.at(5), m.at(6)];
    const bulb: Vec3 = [
      m.at(12) + axis[0] * BULB_HEIGHT,
      m.at(13) + axis[1] * BULB_HEIGHT,
      m.at(14) + axis[2] * BULB_HEIGHT,
    ];
    const distance = Math.hypot(bulb[0] - frameData[16]!, bulb[2] - frameData[18]!);
    if (distance < 40) near.push({ entity, bulb, axis, glow, distance });
  });
  near.sort((a, b) => a.distance - b.distance);
  frameData.fill(0, LAMP_OFFSET, LAMP_OFFSET + LAMPS * 12);
  for (const [i, { bulb, axis, glow, distance }] of near.slice(0, LAMPS).entries()) {
    const power = Math.min(1, Math.max(0, (24 - distance) / 5));
    frameData.set([...bulb, power], LAMP_OFFSET + i * 4);
    frameData.set(axis, LAMP_OFFSET + (LAMPS + i) * 4);
    frameData.set(glow, LAMP_OFFSET + (2 * LAMPS + i) * 4);
    // Shadows come up as the lamp nears, before there is any telling whether it has them.
    frameData[LAMP_OFFSET + (LAMPS + i) * 4 + 3] =
      i < SHADOWED_LAMPS ? Math.min(1, Math.max(0, (16 - distance) / 3)) : 0;
  }
  lamps.track(near);
  return near.filter(({ distance }) => distance < 16);
}

/** Returns whether a chunk that was already drawn has been rebuilt, as when a room is swapped. */
function syncChunks(renderer: RendererContext, world: World, activeCircuit: number) {
  const loaded = new Set<ChunkPlan>();
  const built: ChunkMesh[] = [];
  world.query(R(Chunk, ChunkCells)).each((chunk, plan) => {
    loaded.add(plan);
    let mesh = renderer.chunks.get(plan);
    const circuit = plan.circuits?.get(activeCircuit);
    if (!mesh || mesh.circuit !== circuit) {
      renderer.lighting.invalidate();
      writeLights(renderer, plan, chunk.x, chunk.z, circuit);
      if (!mesh) {
        mesh = loadChunk(renderer, plan, chunk.x, chunk.z, world.get(FloorPlan)!);
        // A chunk loads well before anyone reaches it: the time to send for the full-size
        // images of what stands in it.
        if (renderer.textures.streams) {
          const used = new Set(mesh.batches.map((batch) => renderer.materials[batch.material]!));
          for (const cell of plan.cells)
            for (const prop of cell.props)
              for (const part of renderer.models[modelId(prop.name)]!.parts) used.add(part.material);
          void renderer.textures.sharpen([...used].flatMap((material) => material.textures));
        }
        renderer.lightLists.load(chunk.x, chunk.z);
        renderer.chunks.set(plan, mesh);
        built.push(mesh);
      }
      mesh.circuit = circuit;
    }
  });
  let rebuilt = false;
  for (const [plan, mesh] of renderer.chunks) {
    if (loaded.has(plan)) continue;
    const replaced = built.some((next) => next.x === mesh.x && next.z === mesh.z);
    rebuilt ||= replaced;
    if (!replaced) renderer.lightLists.unload(...mesh.chunk);
    mesh.vertexBuffer.destroy();
    mesh.indexBuffer.destroy();
    renderer.chunks.delete(plan);
  }
  // The shadow view weighs what a hidden panel would have given, so it lists them all.
  renderer.lightLists.keepHidden(renderer.settings.debug === 2);
  if (renderer.lightLists.flush()) renderer.frameBindGroup = renderer.bindFrame();
  return rebuilt;
}

/** Builds everything sized to the canvas. The scene is drawn at the size the tier's current
 * upscaling ratio leaves, and the lens and bloom work at the size of the canvas. */
export function createTargets(renderer: RendererContext, width: number, height: number): Targets {
  const { device } = renderer.gpu;
  const { pipelines, buffers, samplers, quality, samples, upscaler } = renderer;
  const temporal = quality.upscaling === 'temporal';
  const ratio = quality.steps[renderer.step]?.ratio ?? 1;
  const [renderWidth, renderHeight] = getRenderSize(width, height, ratio);
  const attachment = GPUTextureUsage.RENDER_ATTACHMENT;
  const textures: GPUTexture[] = [];
  function texture(descriptor: GPUTextureDescriptor) {
    const target = device.createTexture(descriptor);
    textures.push(target);
    return target;
  }
  const multisampled = (format: GPUTextureFormat) =>
    texture({
      size: [renderWidth, renderHeight],
      format,
      sampleCount: samples,
      usage: attachment,
    }).createView();
  const resolved = (format: GPUTextureFormat, divisor = 1) =>
    texture({
      size: [Math.ceil(renderWidth / divisor), Math.ceil(renderHeight / divisor)],
      format,
      usage: attachment | GPUTextureUsage.TEXTURE_BINDING,
    });
  const resolve = resolved(HDR_FORMAT).createView();
  const fog = renderer.lighting.createFog(renderWidth, renderHeight);
  const shadedTexture = resolved(HDR_FORMAT);
  const shaded = shadedTexture.createView();
  const postBuffer = buffers.post[COMPOSITE]!;
  const viewDepth = resolved(VIEW_DEPTH_FORMAT).createView();
  const viewDepthGroup = device.createBindGroup({
    layout: pipelines.viewDepth.getBindGroupLayout(0),
    entries: [{ binding: 1, resource: resolve }],
  });
  const shadeGroup = device.createBindGroup({
    layout: pipelines.shade.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: postBuffer } },
      { binding: 1, resource: resolve },
      { binding: 2, resource: samplers.linear },
      { binding: 6, resource: fog.view },
      { binding: 7, resource: viewDepth },
    ],
  });
  const exposureGroup = device.createBindGroup({
    layout: pipelines.adaptExposure.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: shaded },
      { binding: 2, resource: samplers.linear },
      { binding: 8, resource: { buffer: postBuffer } },
    ],
  });
  const velocityTexture = resolved(VELOCITY_FORMAT);
  const resolvedVelocity = velocityTexture.createView();
  const motionQuads = resolved(VELOCITY_FORMAT, MOTION_STEP).createView();
  const motionTiles = resolved(VELOCITY_FORMAT, MOTION_TILE).createView();
  const quadGroup = device.createBindGroup({
    layout: pipelines.motionQuads.getBindGroupLayout(0),
    entries: [{ binding: 4, resource: resolvedVelocity }],
  });
  const tileGroup = device.createBindGroup({
    layout: pipelines.motionTiles.getBindGroupLayout(0),
    entries: [{ binding: 4, resource: motionQuads }],
  });
  // A single-sampled depth buffer is also what the upscaler reads.
  const depthTexture = texture({
    size: [renderWidth, renderHeight],
    format: DEPTH_FORMAT,
    sampleCount: samples,
    usage: samples > 1 ? attachment : attachment | GPUTextureUsage.TEXTURE_BINDING,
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

  const texel = new Float32Array(POST_FLOATS);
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
  const compositeGroup = (source: GPUTextureView) =>
    device.createBindGroup({
      layout: pipelines.composite.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: postBuffer } },
        { binding: 1, resource: source },
        { binding: 2, resource: samplers.linear },
        { binding: 3, resource: bloomViews[0]! },
        { binding: 4, resource: resolvedVelocity },
        { binding: 5, resource: motionTiles },
        { binding: 7, resource: viewDepth },
      ],
    });

  // Bloom starts at half the canvas whichever image feeds it.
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

  let upscaled: Targets['upscaled'];
  if (upscaler) {
    // Sizing the upscaler drops its history and reallocates its output.
    upscaler.configure({
      displayWidth: width,
      displayHeight: height,
      renderWidth,
      renderHeight,
      path: quality.upscaling,
    });
    const output = upscaler.output.createView();
    upscaled = {
      color: shadedTexture,
      depth: temporal ? depthTexture : undefined,
      velocity: temporal ? velocityTexture : undefined,
      threshold: group(pipelines.threshold, buffers.post[0]!, output, [width, height]),
      composite: compositeGroup(output),
    };
    void upscaler.prepare().catch((error: unknown) => {
      console.warn('The upscaler is unavailable. Stretching the frame instead.', error);
      if (renderer.upscaler === upscaler) renderer.upscaler = undefined;
    });
  }

  return {
    fog,
    destroy() {
      fog.destroy();
      for (const target of textures) target.destroy();
    },
    width,
    height,
    renderWidth,
    renderHeight,
    ratio,
    color: samples > 1 ? multisampled(HDR_FORMAT) : undefined,
    multisampledVelocity: samples > 1 ? multisampled(VELOCITY_FORMAT) : undefined,
    depth: depthTexture.createView(),
    shaded,
    shadeGroup,
    exposureGroup,
    upscaled,
    resolvedVelocity,
    motionQuads,
    quadGroup,
    motionTiles,
    tileGroup,
    resolve,
    viewDepth,
    viewDepthGroup,
    bloomViews,
    bloomSizes,
    threshold,
    downsample,
    upsample,
    composite: compositeGroup(shaded),
  };
}

const _cameraPosition = vec3.create();

export function drawFrame(renderer: RendererContext, world: World) {
  const { gpu, pipelines, buffers, settings, quality } = renderer;
  const { device, canvas } = gpu;
  if (canvas.width === 0 || canvas.height === 0) return;

  const resized =
    !renderer.targets ||
    renderer.targets.width !== canvas.width ||
    renderer.targets.height !== canvas.height ||
    renderer.targets.ratio !== (quality.steps[renderer.step]?.ratio ?? 1);
  if (resized) {
    renderer.targets?.destroy();
    renderer.targets = createTargets(renderer, canvas.width, canvas.height);
  }
  const targets = renderer.targets!;
  const { renderWidth, renderHeight } = targets;
  // Stretch the smaller frame for as long as the upscaler's passes are compiling.
  const upscaler = renderer.upscaler?.isReady ? renderer.upscaler : undefined;
  const upscaled = upscaler && targets.upscaled;

  const view = world.queryFirst(View, IsActive)!.get(View)!;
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
  // Motion is measured between two unjittered views, so a still surface reports none.
  frame.set(renderer.previousView, 24);
  renderer.previousView.set(vp as Mat4);
  frame.set([frame[19]!, frame[22]!, renderWidth, renderHeight], 40);
  frame.set(vp as Mat4, 0);
  // On the temporal path each frame samples the scene a fraction of a pixel away from
  // the last one. The upscaler knows the offsets and resolves them into the larger image.
  const jitter = upscaled ? upscaler.beginFrame() : null;
  const jitterX = jitter?.x ?? 0;
  const jitterY = jitter?.y ?? 0;
  if (jitter) {
    const shiftX = (-2 * jitterX) / renderWidth;
    const shiftY = (2 * jitterY) / renderHeight;
    for (let column = 0; column < 16; column += 4) {
      frame[column] = frame[column]! + shiftX * frame[column + 3]!;
      frame[column + 1] = frame[column + 1]! + shiftY * frame[column + 3]!;
    }
  }
  // Sample the surface maps as finely as the display will show them.
  frame.set([jitterX, jitterY, upscaled ? renderWidth / targets.width : 1, 0], JITTER_OFFSET);
  frame.set([_cameraPosition[0], _cameraPosition[1], _cameraPosition[2], time.elapsed], 16);
  frame.set([dream.breath, settings.debug, dream.depth, shutter], 20);
  frame[44] = dream.forgetting;
  frame[45] = Math.max(0, dream.forgetting - dream.trace);
  const cycle = world.get(DoorCycle)!;
  frame[46] = cycle.locked ? 1 : cycle.power;
  frame[47] = cycle.locked ? cycle.power : 1;
  const outage = world.get(Outage)!;
  frame[48] = 1 - outage.power;
  const chroma = world.get(Chroma)!;
  frame.set([chroma.red, chroma.green, chroma.blue, chroma.strength], CHROMA_OFFSET);
  // Probes store how much of the TV room they see, independent of the film.
  if (frame[TV_OFFSET + 3] !== renderer.television.uniforms[3]) renderer.lighting.invalidate();
  frame.set(renderer.television.uniforms, TV_OFFSET);
  const plan = world.get(FloorPlan)!;
  const blue = plan.blueDoor && thresholdPosition(plan.blueDoor);
  const { since, glow } = world.get(Revelation)!;
  const home = world.queryFirst(Bedroom)?.get(Bedroom);
  const yaw = home?.yaw ?? 0;
  frame.set(
    [
      blue?.x ?? 0,
      blue?.z ?? 0,
      plan.bedroom ? openFraction(since) : blue ? glow : 0,
      plan.bedroom ? since : -1,
      home?.x ?? 0,
      home?.z ?? 0,
      Math.cos(yaw),
      Math.sin(yaw),
      ENTRY.x,
      ENTRY.z,
      YELLOW.x,
      YELLOW.z,
    ],
    HOME_OFFSET
  );
  frame[49] = cycle.spill;
  frame[50] = Math.min(1, Math.max(0, settings.gi));
  frame[51] = settings.debug ? 0 : Math.max(0, settings.volumetrics);
  frame[54] = FOG_RANGE;
  frame[55] = -MAX_DROP;
  // A room swapped behind a door is new everywhere at once. Frames remembered from before
  // it would show through the new one for a second.
  const swapped = syncChunks(renderer, world, outage.circuit);

  // Reject offscreen chunks before projecting their walls. Use the current
  // meshes so removed walls disappear as soon as a chunk regrows.
  const { visibility } = renderer;
  visibility.begin(view.position, vp, view.near);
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

  // The lens and the film work on the image that is shown, at whatever size it has by then.
  const shownWidth = upscaled ? targets.width : renderWidth;
  const shownHeight = upscaled ? targets.height : renderHeight;
  const post = renderer.postData;
  post.set(
    [
      1 / shownWidth,
      1 / shownHeight,
      settings.debug ? 0 : (2 * Math.tan(view.fov / 2)) / renderHeight,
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
  post[12] = shutter;
  // Hold the current exposure through the door flash and brief circuit outages.
  post[13] = cycle.power === 1 && outage.power === 1 ? Math.max(0, time.delta) : 0;
  device.queue.writeBuffer(buffers.post[COMPOSITE]!, 0, post);

  const domed = renderer.dome.update(world, {
    viewProjection: frame.subarray(0, 16),
    previousViewProjection: frame.subarray(24, 40),
    eye: _cameraPosition,
    screen: [jitterX, jitterY, renderWidth, renderHeight],
    pixel: (2 * Math.tan(view.fov / 2)) / renderHeight,
  });
  renderer.figure.update(world, (2 * Math.tan(view.fov / 2)) / renderHeight, visibility);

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
  if (domed && !settings.debug) renderer.dome.prepare(encoder);
  const lampsNear = gatherLamps(renderer, world);
  renderer.lampShadows.draw(encoder, world, renderer.models, lampsNear);
  if (frame[50] || frame[51]) {
    const origin = renderer.lighting.update(
      encoder,
      frame[16]!,
      frame[18]!,
      frame[47]!,
      frame[48]!,
      frame[22]!,
      chroma.strength * chroma.turn,
      settings.bounce * (1 - settings.mood * dream.depth ** 0.6),
      [...frame.subarray(46, 50), ...frame.subarray(CHROMA_OFFSET, CHROMA_OFFSET + 4)],
      renderer.lamps
    );
    frame.set(origin, 52);
  }
  device.queue.writeBuffer(buffers.frame, 0, frame);
  if (frame[51]! > 0) targets.fog.draw(encoder);
  if (!settings.debug)
    renderer.figure.prepare(encoder, renderer.frameBindGroup, renderWidth, renderHeight);

  // Without multisampling the scene is drawn straight into what the later passes read.
  const attachment = (
    multisampled: GPUTextureView | undefined,
    single: GPUTextureView,
    alpha: number
  ): GPURenderPassColorAttachment => ({
    view: multisampled ?? single,
    resolveTarget: multisampled ? single : undefined,
    clearValue: [0, 0, 0, alpha],
    loadOp: 'clear',
    storeOp: multisampled ? 'discard' : 'store',
  });
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      attachment(targets.color, targets.resolve, 1),
      attachment(targets.multisampledVelocity, targets.resolvedVelocity, 0),
    ],
    depthStencilAttachment: {
      view: targets.depth,
      depthClearValue: 1,
      depthLoadOp: 'clear',
      depthStoreOp: upscaled?.depth ? 'store' : 'discard',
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
  if (!settings.debug) {
    renderer.figure.drawShadow(pass);
    renderer.figure.draw(pass);
  }
  // Draw at the clear depth, after opaque surfaces and alpha-tested leaves. Near a dome its night
  // is what there is outside of everything.
  if (domed && !settings.debug) {
    renderer.dome.draw(pass);
    pass.setBindGroup(0, renderer.frameBindGroup);
  } else if (!settings.debug) {
    pass.setPipeline(pipelines.sky);
    pass.setBindGroup(1, renderer.materials[0]!.bindGroup);
    drawFullscreen(pass);
  }
  renderer.contacts?.draw(pass);
  // Only draw while the other floor is breaking through, even if we stay in the room.
  if (!settings.debug && frame[45]! > 0.02) {
    pass.setPipeline(pipelines.motes);
    pass.setBindGroup(0, renderer.frameBindGroup);
    pass.draw(4, MOTE_GRID * MOTE_GRID * MOTES_PER_CELL);
  }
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

  screen(targets.viewDepth, pipelines.viewDepth, targets.viewDepthGroup);
  screen(targets.shaded, pipelines.shade, targets.shadeGroup);
  if (!settings.debug) {
    const adapt = encoder.beginComputePass({ label: 'Eye adaptation' });
    adapt.setPipeline(pipelines.adaptExposure);
    adapt.setBindGroup(0, targets.exposureGroup);
    adapt.dispatchWorkgroups(1);
    adapt.end();
  }
  if (shutter > 0) {
    screen(targets.motionQuads, pipelines.motionQuads, targets.quadGroup);
    screen(targets.motionTiles, pipelines.motionTiles, targets.tileGroup);
  }
  if (upscaled) {
    upscaler.encode(
      encoder,
      {
        color: upscaled.color,
        depth: upscaled.depth,
        velocity: upscaled.velocity,
        deltaTime: time.delta,
        reset: cut || swapped,
      },
      { near: view.near, far: view.far, perspective: true }
    );
  }
  screen(targets.bloomViews[0]!, pipelines.threshold, upscaled?.threshold ?? targets.threshold);
  for (let level = 1; level < BLOOM_LEVELS; level++) {
    screen(targets.bloomViews[level]!, pipelines.downsample, targets.downsample[level - 1]!);
  }
  for (let level = BLOOM_LEVELS - 2, i = 0; level >= 0; level--, i++) {
    screen(targets.bloomViews[level]!, pipelines.upsample, targets.upsample[i]!, true);
  }
  screen(
    gpu.context.getCurrentTexture().createView(),
    pipelines.composite,
    upscaled?.composite ?? targets.composite
  );

  device.queue.submit([encoder.finish()]);
}
