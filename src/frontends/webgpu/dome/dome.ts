import type { World } from 'koota';
import { mat4, smoothstep, type Mat4 } from 'math';
import { BAR_DEPTH, BAR_EDGE, BARS } from '../../../dome/cage.ts';
import {
  APSE_RADIUS,
  CEILING,
  CHEEK_HEIGHT,
  CHEEK_REACH,
  COLUMN_RADIUS,
  COLUMNS,
  DADO,
  DAIS_EDGE,
  DAIS_HEIGHT,
  ENTABLATURE,
  FIGURE_BASE,
  FIGURE_HEIGHT,
  FRONT_HALF_WIDTH,
  FRONT_TOP,
  LAMP_ANCHOR,
  NAVE_COLUMNS,
  NAVE_HALF_WIDTH,
  NAVE_LENGTH,
  PILASTER_COUNT,
  PILASTER_RADIUS,
  PILASTERS,
  PLINTH_HEIGHT,
  PLINTH_RADIUS,
  SPRING,
  STEP_HALF_WIDTH,
  TERRACE,
  toDome,
} from '../../../dome/plan.ts';
import { Dome, SECTORS } from '../../../dome/traits.ts';
import { Figure, FORMS, SLICES, Wake } from '../../../figure/traits.ts';
import { FloorPlan, Passage } from '../../../level/traits.ts';
import { Time } from '../../../time/traits.ts';
import { loadForms, type Form } from '../forms.ts';
import type { Quality } from '../quality.ts';
import { VERTEX_LAYOUT } from './geometry.ts';
import { buildHall, FADING, Material } from './mesh.ts';
import { loadStones, STONES } from './stones.ts';

/** Float offsets in the Frame uniform, in the order in common.wgsl. */
const WAKE_AT = 16 + 11 * 4;
const NAVE_AT = WAKE_AT + SLICES;
const STAR_MELT_AT = NAVE_AT + 2;
const DAY_AT = NAVE_AT + 3;
const FALL_AT = NAVE_AT + 4;
const SUN_AT = FALL_AT + SECTORS;
const PREVIOUS_AT = SUN_AT + 4;
const SCREEN_AT = PREVIOUS_AT + 16;
const LOOK_AT = SCREEN_AT + 4;
const DRESS_AT = LOOK_AT + 4;
const STEP_AT = DRESS_AT + SECTORS;
const SHADE_AT = STEP_AT + 4;
const LAMP_COLUMNS_AT = SHADE_AT + 2 * 16;
/** The directions from the lamp, and the strips of floor along the sun's rays, that the columns in the way are kept for. */
const COLUMN_BINS = 64;
const SUN_COLUMNS_AT = LAMP_COLUMNS_AT + COLUMN_BINS;
const SUN_ACROSS_AT = SUN_COLUMNS_AT + COLUMN_BINS;
const FRAME_FLOATS = SUN_ACROSS_AT + 4;
/** How far a figure may reach to either side of its middle, in its own heights. */
const REACH = 0.56;
const MOTES = 1100;
/** The radius of the lamp's glass, which sets how soft every shadow is. */
const LAMP_RADIUS = 0.13;
const LAMP_POWER = 44;
const LAMP_COLOR = [1, 0.74, 0.46] as const;
/** Brings the light of this place to the measure of the rest. */
const EXPOSURE = 0.8;

/** Everything upright that throws a shadow: where its foot is, and its radius. */
const LASTING = [
  ...COLUMNS.map(([x, z]) => [x, DAIS_HEIGHT, z, COLUMN_RADIUS] as const),
  ...PILASTERS.map(
    (angle) =>
      [
        (APSE_RADIUS - 0.04) * Math.cos(angle),
        DADO,
        (APSE_RADIUS - 0.04) * Math.sin(angle),
        PILASTER_RADIUS,
      ] as const
  ),
];
// The nave's columns come last, since they are the ones that go.
const CAPSULES = [...LASTING, ...NAVE_COLUMNS.map(([x, z]) => [x, 0, z, COLUMN_RADIUS] as const)];
/** How much of its radius a column's shadow is thrown by. Keep in step with passHall in common.wgsl. */
const SHADOW_RADIUS = 0.94;
/** A column's shadow has an edge this wide at the least. Keep in step with passCapsule. */
const SHADOW_EDGE = 0.004;
/** How far the sun's light is followed. */
const SKY_REACH = 60;

/**
 * Which columns can stand between a light and a point, so that no point asks about the rest.
 * Seen from above, a column covers a few of the directions from the lamp, and a band of the
 * floor along the sun's rays. Either is taken a little wide, by as much as a shadow's edge
 * can spread.
 */
function writeColumns(bits: Uint32Array, lamp: ArrayLike<number>, sun: ArrayLike<number>) {
  bits.fill(0, LAMP_COLUMNS_AT, SUN_COLUMNS_AT + COLUMN_BINS);
  // Counted round a square from 0 to 4, as columnsToward in common.wgsl counts it.
  const round = (x: number, z: number) => {
    const t = x / Math.max(Math.abs(x) + Math.abs(z), 1e-6);
    return z >= 0 ? 1 - t : 3 + t;
  };
  const length = Math.hypot(sun[0]!, sun[2]!);
  const across = length > 1e-4 ? [-sun[2]! / length, sun[0]! / length] : [1, 0];
  const strips = 2;
  for (const [i, [x, , z, radius]] of CAPSULES.entries()) {
    const bit = 1 << i;
    const reach = radius * SHADOW_RADIUS + SHADOW_EDGE + 0.02;
    const [dx, dz] = [x - lamp[0]!, z - lamp[2]!];
    const away = Math.hypot(dx, dz);
    const wide = reach + LAMP_RADIUS;
    let first = 0;
    let count = COLUMN_BINS;
    if (away > wide) {
      const middle = Math.atan2(dz, dx);
      const half = Math.asin(wide / away);
      const per = COLUMN_BINS / 4;
      first = Math.floor(round(Math.cos(middle - half), Math.sin(middle - half)) * per);
      const last = Math.floor(round(Math.cos(middle + half), Math.sin(middle + half)) * per);
      count = ((last - first + COLUMN_BINS) % COLUMN_BINS) + 1;
    }
    for (let k = 0; k < count; k++) bits[LAMP_COLUMNS_AT + ((first + k) % COLUMN_BINS)]! |= bit;

    const spread = reach + SUN_RADIUS * SKY_REACH;
    const over = x * across[0]! + z * across[1]!;
    const strip = (at: number) =>
      Math.min(Math.max(Math.floor(at * strips + COLUMN_BINS / 2), 0), COLUMN_BINS - 1);
    for (let k = strip(over - spread); k <= strip(over + spread); k++)
      bits[SUN_COLUMNS_AT + k]! |= bit;
  }
  return [across[0]!, across[1]!, strips, 0];
}

/** The hall's measurements and the numbers of its materials, as the shaders read them. */
function writePlan() {
  const number = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);
  const capsules = CAPSULES;
  const lasting = LASTING.length;
  const lines = [
    `const APSE_RADIUS = ${number(APSE_RADIUS)};`,
    `const DAIS_HEIGHT = ${number(DAIS_HEIGHT)};`,
    `const DAIS_EDGE = ${number(DAIS_EDGE)};`,
    `const DADO = ${number(DADO)};`,
    `const ENTABLATURE = ${number(ENTABLATURE)};`,
    `const SPRING = ${number(SPRING)};`,
    `const FRONT_HALF_WIDTH = ${number(FRONT_HALF_WIDTH)};`,
    `const FRONT_TOP = ${number(FRONT_TOP)};`,
    `const STEP_HALF_WIDTH = ${number(STEP_HALF_WIDTH)};`,
    `const CHEEK_TOP = ${number(CHEEK_HEIGHT)};`,
    `const CHEEK_REACH = ${number(CHEEK_REACH)};`,
    `const TERRACE = ${number(TERRACE)};`,
    `const NAVE_HALF_WIDTH = ${number(NAVE_HALF_WIDTH)};`,
    `const NAVE_LENGTH = ${number(NAVE_LENGTH)};`,
    `const CEILING = ${number(CEILING)};`,
    // The directions from the lamp the nave's fading is kept for, the columns that fade with
    // it, and what is added to the material of a face of it.
    `const SECTORS = ${SECTORS}i;`,
    `const FALL_VECTORS = ${SECTORS / 4};`,
    `const FADING_COLUMNS = ${lasting}u;`,
    `const FADING = ${FADING}u;`,
    // The side of a slab of the floor, the height of a course of the front wall, and the
    // stones of its arch: how far out they reach from its middle, and how many there are.
    `const TILE = 0.62;`,
    `const COURSE = 0.54;`,
    `const ARCH_OUTER = ${number(APSE_RADIUS + 1.3)};`,
    `const ARCH_STONES = 33.0;`,
    `const PLINTH_RADIUS = ${number(PLINTH_RADIUS)};`,
    `const PLINTH_HEIGHT = ${number(PLINTH_HEIGHT)};`,
    `const PILASTER_COUNT = ${PILASTER_COUNT};`,
    // The glow of the onyx, the lamp's haze and the light scattered by the flower.
    `const GLOW = vec3f(1.0, 0.52, 0.17) * 1.25;`,
    `const ONYX_LIGHT = 0.07;`,
    // The light of the night sky, which fills what the lamp leaves dark.
    `const NIGHT = vec3f(0.0095, 0.009, 0.036);`,
    // The night itself, overhead and at the horizon, and how far the lamp's haze is counted into it.
    `const SKY_HIGH = vec3f(0.0004, 0.00045, 0.002);`,
    `const SKY_LOW = vec3f(0.002, 0.002, 0.008);`,
    `const SKY_REACH = ${number(SKY_REACH)};`,
    // The pole of the Milky Way and the light of its unresolved stars.
    `const MILKY_WAY = vec3f(0.5145, 0.3430, -0.7860);`,
    `const MILKY_LIGHT = vec3f(0.0016, 0.0018, 0.0036);`,
    // How much of the onyx's glow the figure takes. Stone this pale would turn to terracotta under all of it.
    `const FIGURE_GLOW = 0.3;`,
    `const HAZE = 0.0007;`,
    // Where the dust drifts, how big a speck is, and how much of the lamp's light it sends on.
    `const MOTE_MIN = vec3f(-4.4, 0.3, -4.2);`,
    `const MOTE_MAX = vec3f(4.4, 7.5, 7.5);`,
    `const MOTE_SIZE = 0.0022;`,
    `const MOTE_LIGHT = 9.0;`,
    `const ROSE_LIGHT = vec3f(1.0, 0.12, 0.26);`,
    // How much of the light that falls on the floor comes back up off it, and how many times
    // finer the second laying of a stone's photograph is than the first.
    `const BOUNCE = 1.0;`,
    `const FINER = 4.3;`,
    // How a new form is born out of an old one, in heights of the figure. It starts this
    // small and this far down inside it, and shows this far out from the old surface when it
    // has half risen. The old one may stand this far from it when half given way, and at
    // its foot it spreads by this share, slumps by this share of its height and runs down
    // this far. The two are joined to this width where they meet.
    `const BORN_SMALL = 0.72;`,
    `const BORN_LOW = 0.26;`,
    `const GROW = 0.1;`,
    `const HOLD = 0.16;`,
    `const SPREAD = 0.55;`,
    `const SLUMP = 0.22;`,
    `const SAG = 0.07;`,
    `const JOIN = 0.05;`,
    // The figure's slices, and the bars of the lamp's cage as the angle each stands at and half its width.
    `const SLICES = ${SLICES}u;`,
    `const WAKE_VECTORS = ${SLICES / 4};`,
    `const FIGURE_REACH = ${number(REACH)};`,
    `const BAR_COUNT = ${BARS.length}u;`,
    `const BARS = array<vec2f, ${BARS.length}>(${BARS.map(
      ([at, half]) => `vec2f(${number(at)}, ${number(half)})`
    ).join(', ')});`,
    `const BAR_EDGE = ${number(BAR_EDGE)};`,
    `const BAR_DEPTH = ${number(BAR_DEPTH)};`,
    `const NOISE_SIZE = ${NOISE}.0;`,
    `const TILE_PIXELS = ${TILE_PIXELS}u;`,
    `const COLUMN_COUNT = ${capsules.length}u;`,
    `const COLUMN_BINS = ${COLUMN_BINS}u;`,
    `const COLUMN_VECTORS = ${COLUMN_BINS / 4};`,
    `const COLUMN_RADIUS = ${number(COLUMN_RADIUS)};`,
    `const COLUMNS = array<vec4f, ${capsules.length}>(${capsules
      .map((c) => `vec4f(${c.map(number).join(', ')})`)
      .join(', ')});`,
    ...Object.entries(Material).map(([name, id]) => `const M_${name.toUpperCase()} = ${id}u;`),
    ...STONES.map((name, layer) => `const S_${name.toUpperCase()} = ${layer}u;`),
  ];
  return lines.join('\n');
}

/** Where the figure's forms start among the things the scene's shaders are given. The frame, two samplers, the stones and what is worked out ahead of the scene come first. */
const FORMS_AT = 8;

/**
 * The figure's forms as the shaders read them: a fine and a wide texture for each, and a way
 * to read one by its number, since a shader cannot pick a texture by number itself.
 */
function writeForms(forms: Form[]) {
  const count = forms.length;
  const chain = FORMS.length;
  const portrait = forms[count - 1]!;
  const each = (write: (form: number) => string) =>
    Array.from({ length: count }, (_, form) => write(form)).join('\n');
  const pick = (read: (form: number) => string) =>
    `switch form {\n${each((form) =>
      form < count - 1
        ? `case ${form}u { return ${read(form)}; }`
        : `default { return ${read(form)}; }`
    )}\n}`;
  return [
    `const FORMS = ${chain}u;`,
    // Which of them is the rose, and where its petals are kept.
    `const ROSE = ${FORMS.indexOf('rose')}u;`,
    `const PETALS = ${chain}u;`,
    `const WOMAN = ${FORMS.indexOf('pudicitia')}u;`,
    `const PORTRAIT = ${count - 1}u;`,
    `const PORTRAIT_MIN = vec3f(${portrait.min.join(', ')});`,
    `const PORTRAIT_MAX = vec3f(${portrait.max.join(', ')});`,
    `const PORTRAIT_VOXEL = ${portrait.voxel};`,
    each(
      (form) =>
        `@group(0) @binding(${FORMS_AT + form * 2}) var fine${form}: texture_3d<f32>;\n` +
        `@group(0) @binding(${FORMS_AT + 1 + form * 2}) var wide${form}: texture_3d<f32>;`
    ),
    `fn formDistance(form: u32, uvw: vec3f) -> f32 {\n${pick((form) => {
      const band = form === count - 1 ? portrait.band : 'frame.field.x';
      return `fineDistance(fine${form}, wide${form}, uvw, ${band})`;
    })}\n}`,
    `fn formDistanceWide(form: u32, uvw: vec3f) -> f32 {\n${pick(
      (form) => `textureSampleLevel(wide${form}, fieldSampler, uvw, 0.0).r`
    )}\n}`,
  ].join('\n');
}

/**
 * The sun breaks the horizon behind the woman as she is seen from the back, then climbs and
 * goes round ahead of the visitor. By day it stands high over their shoulder and lights her face.
 */
function writeSun(data: Float32Array, hour: number, dawn: number, day: number) {
  const altitude = -0.064 + 0.19 * dawn + 0.4 * day;
  const azimuth = 0.1 + 0.62 * hour ** 1.4;
  data[SUN_AT] = Math.sin(azimuth) * Math.cos(altitude);
  data[SUN_AT + 1] = Math.sin(altitude);
  data[SUN_AT + 2] = Math.cos(azimuth) * Math.cos(altitude);
  data[SUN_AT + 3] = dawn;
}

/** The sun shows once its upper edge is over the horizon. Keep in step with SUN_RADIUS in common.wgsl. */
const SUN_RADIUS = 0.018;
/** The pictures the lamp and the sun keep of the figure's shadow. */
const SHADE: GPUTextureFormat = 'rgba16float';

type Vec3 = [number, number, number];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const scaled = (a: Vec3, by: number): Vec3 => [a[0] * by, a[1] * by, a[2] * by];
const unit = (a: Vec3) => scaled(a, 1 / Math.hypot(...a));

/**
 * How a light looks on the figure's box, which fills the picture it keeps of the figure's
 * shadow. The lamp looks out from where it hangs, and `light` is that place. The sun looks
 * along its rays from the middle of the box, and `light` is the way to it. See Shade in
 * common.wgsl.
 */
function writeShade(data: Float32Array, at: number, corners: Vec3[], light: Vec3, lamp: boolean) {
  const middle = scaled(
    corners.reduce((sum, c) => [sum[0] + c[0], sum[1] + c[1], sum[2] + c[2]]),
    1 / corners.length
  );
  const eye = lamp ? light : middle;
  const ahead = unit(
    lamp ? [middle[0] - eye[0], middle[1] - eye[1], middle[2] - eye[2]] : scaled(light, -1)
  );
  const across = unit(cross(Math.abs(ahead[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0], ahead));
  const up = cross(ahead, across);
  let wide = 1e-3;
  let tall = 1e-3;
  for (const corner of corners) {
    const q: Vec3 = [corner[0] - eye[0], corner[1] - eye[1], corner[2] - eye[2]];
    const over = lamp ? Math.max(dot(q, ahead), 0.05) : 1;
    wide = Math.max(wide, Math.abs(dot(q, across)) / over);
    tall = Math.max(tall, Math.abs(dot(q, up)) / over);
  }
  // A little is left round the edge, where the picture has nothing to go on from outside.
  data.set([...scaled(across, 1 / (wide * 1.03)), 0], at);
  data.set([...scaled(up, 1 / (tall * 1.03)), 0], at + 4);
  data.set([...ahead, 0], at + 8);
  data.set([...eye, lamp ? 1 : 0], at + 12);
}

/** Pixels to a side of a tile that one ray goes ahead for. */
const TILE_PIXELS = 8;
const AHEAD: GPUTextureFormat = 'r32float';
const SHAPE: GPUTextureFormat = 'rg32float';
const FACING: GPUTextureFormat = 'rgba8unorm';

/** Random numbers to a side of the volume the stones' clouds and veins are read out of. */
const NOISE = 64;

function createNoise(device: GPUDevice) {
  const values = new Uint8Array(NOISE ** 3);
  let seed = 1;
  for (let i = 0; i < values.length; i++) {
    // Any numbers will do as long as they are the same ones every time.
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    values[i] = seed >>> 24;
  }
  const size = [NOISE, NOISE, NOISE];
  const texture = device.createTexture({
    label: 'dome noise',
    size,
    dimension: '3d',
    format: 'r8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture }, values, { bytesPerRow: NOISE, rowsPerImage: NOISE }, size);
  return texture;
}

type Options = {
  device: GPUDevice;
  quality: Quality;
  color: GPUTextureFormat;
  velocity: GPUTextureFormat;
  depth: GPUTextureFormat;
};

/**
 * The hall takes long enough to build that it would hold a frame up, and somebody is walking
 * while it is built. It is built a piece at a time, and frames are let through between pieces.
 */
async function buildBetweenFrames() {
  const pieces = buildHall();
  let since = performance.now();
  for (;;) {
    const piece = pieces.next();
    if (piece.done) return piece.value;
    if (performance.now() - since > 3) {
      await new Promise((resolve) => setTimeout(resolve));
      since = performance.now();
    }
  }
}

/** What the frame round it is drawn with. The matrices are of the whole place. */
export type DomeView = {
  viewProjection: ArrayLike<number>;
  previousViewProjection: ArrayLike<number>;
  eye: ArrayLike<number>;
  /** Jitter in pixels, and the size of the scene in pixels. */
  screen: readonly [number, number, number, number];
  /** The angle one pixel covers. */
  pixel: number;
};

const _place = mat4.create();
const _matrix = mat4.create();

/**
 * Draws the dome, the night over it, and the figure under it by the light of its lamp. It keeps
 * its own space, with the middle of its floor at the origin. Nothing is fetched or compiled until
 * somebody is well on the way to the first of them.
 */
export function createDome({ device, quality, color, velocity, depth }: Options) {
  /** With several samples a pixel, the hall and the figure are worked out in passes of their own. */
  const apart = quality.samples > 1;
  type Ready = Record<
    'depth' | 'hall' | 'nave' | 'going' | 'figure' | 'sky' | 'motes',
    GPURenderPipeline
  > & {
    /** `few` is the little that laying it on needs of everything, which leaves room for what was laid. */
    laid?: {
      few: GPUBindGroup;
      layout: GPUBindGroupLayout;
      hall: GPURenderPipeline;
      figure: GPURenderPipeline;
    };
    bind: (ahead: GPUTexture) => GPUBindGroup;
    /** For writing the tiles with. */
    without: GPUBindGroup;
    ahead: GPURenderPipeline;
    /** Takes down what a light sees of the figure, and where that is kept, a layer to a light. */
    shade: GPURenderPipeline;
    shadeViews: GPUTextureView[];
    vertices: GPUBuffer;
    indices: GPUBuffer;
    count: number;
    /** Where what does not last starts among the indices. */
    fading: number;
    form: Form;
  };
  const data = new Float32Array(FRAME_FLOATS);
  /** The same, for what is kept in it as bits. */
  const bits = new Uint32Array(data.buffer);
  const frame = device.createBuffer({
    label: 'dome',
    size: data.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const owned: { destroy(): void }[] = [frame];
  let ready: Ready | undefined;
  let started = false;
  let destroyed = false;
  let active = false;
  /** Whether the lamp and the sun are throwing shadows this frame. */
  const shining = [false, false];

  const target = (label: string, width: number, height: number, format: GPUTextureFormat) =>
    device.createTexture({
      label: `dome ${label}`,
      size: [width, height],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
  type Laid = Record<'hall' | 'facing' | 'depth' | 'figure' | 'shape', GPUTexture> & {
    group: GPUBindGroup;
  };
  /** What is drawn ahead of the scene, at the size the scene has now. */
  let screen:
    | { width: number; height: number; tiles: GPUTexture; group: GPUBindGroup; laid?: Laid }
    | undefined;

  function clearScreen() {
    if (!screen) return;
    const { tiles, laid } = screen;
    tiles.destroy();
    for (const each of [laid?.hall, laid?.facing, laid?.depth, laid?.figure, laid?.shape])
      each?.destroy();
    screen = undefined;
  }

  function fitScreen({ bind, laid: pipelines }: Ready, width: number, height: number) {
    if (screen?.width === width && screen.height === height) return screen;
    clearScreen();
    const tiles = target(
      'tiles',
      Math.ceil(width / TILE_PIXELS),
      Math.ceil(height / TILE_PIXELS),
      AHEAD
    );
    let laid: Laid | undefined;
    if (pipelines) {
      const hall = target('hall', width, height, color);
      const facing = target('facing', width, height, FACING);
      const figure = target('figure', width, height, color);
      const shape = target('shape', width, height, SHAPE);
      const group = device.createBindGroup({
        layout: pipelines.layout,
        entries: [hall, figure, shape, facing].map((texture, binding) => ({
          binding,
          resource: texture.createView(),
        })),
      });
      laid = {
        hall,
        facing,
        figure,
        shape,
        depth: target('hall depth', width, height, depth),
        group,
      };
    }
    return (screen = { width, height, tiles, group: bind(tiles), laid });
  }

  /** How much of the hall there is to draw. */
  function standing({ count, fading }: Ready) {
    const least = data[NAVE_AT]!;
    // What is on its way out is only known to be there once its colour has been worked out.
    const going = least < 1 && data[NAVE_AT + 1]! > 0;
    return { going, settled: least < 1 && !going ? count : fading };
  }

  /** The hall itself. What can be seen of it is settled first, since the stone is slow to work out. */
  function drawHall(pass: GPURenderPassEncoder, dome: Ready) {
    const { going, settled } = standing(dome);
    pass.setPipeline(dome.depth);
    pass.drawIndexed(settled);
    pass.setPipeline(dome.hall);
    pass.drawIndexed(settled);
    if (going) {
      pass.setPipeline(dome.nave);
      pass.drawIndexed(dome.count - dome.fading, 1, dome.fading);
    }
  }

  async function load() {
    const [{ dome: code }, stones, forms, mesh] = await Promise.all([
      import('../shaders/index.ts'),
      loadStones(device),
      loadForms(device, quality),
      buildBetweenFrames(),
    ]);
    owned.push(stones.color, stones.relief);
    if (destroyed) return (stones.color.destroy(), stones.relief.destroy());
    const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const layout = device.createBindGroupLayout({
      label: 'dome',
      entries: [
        { binding: 0, visibility: both, buffer: {} },
        // The dust asks about shadows where it stands, in its vertex shader.
        { binding: 1, visibility: both, sampler: {} },
        { binding: 2, visibility: both, sampler: {} },
        ...[3, 4].map((binding) => ({
          binding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { viewDimension: '2d-array' } as const,
        })),
        { binding: 5, visibility: both, texture: { viewDimension: '3d' } },
        {
          binding: 6,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'unfilterable-float' },
        },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } },
        ...forms.flatMap((_, i) =>
          [0, 1].map((k) => ({
            binding: FORMS_AT + i * 2 + k,
            visibility: both,
            texture: { viewDimension: '3d' } as const,
          }))
        ),
      ],
    });
    const noise = createNoise(device);
    const nothing = target('no tiles', 1, 1, AHEAD);
    const size = quality.name === 'mobile' ? 128 : 192;
    const shades = device.createTexture({
      label: 'dome shade',
      size: [size, size, 2],
      format: SHADE,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const unshaded = target('no shade', 1, 1, SHADE);
    owned.push(noise, nothing, shades, unshaded);
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: frame } },
      {
        binding: 1,
        resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
      },
      {
        // A stone repeats across whatever it covers, and is seen at every distance and slant.
        binding: 2,
        resource: device.createSampler({
          magFilter: 'linear',
          minFilter: 'linear',
          mipmapFilter: 'linear',
          addressModeU: 'repeat',
          addressModeV: 'repeat',
          addressModeW: 'repeat',
          maxAnisotropy: 8,
        }),
      },
      { binding: 3, resource: stones.color.createView({ dimension: '2d-array' }) },
      { binding: 4, resource: stones.relief.createView({ dimension: '2d-array' }) },
      { binding: 5, resource: noise.createView() },
      ...forms.flatMap((form, i) => [
        { binding: FORMS_AT + i * 2, resource: form.fine.createView() },
        { binding: FORMS_AT + 1 + i * 2, resource: form.wide.createView() },
      ]),
    ];
    /**
     * Everything, with the tiles and the lights' pictures to read or, while those are being
     * written, nothing in their place.
     */
    const bind = (ahead: GPUTexture, shade = shades) =>
      device.createBindGroup({
        layout,
        entries: [
          ...entries,
          { binding: 6, resource: ahead.createView() },
          { binding: 7, resource: shade.createView({ dimension: '2d-array' }) },
        ],
      });
    const module = device.createShaderModule({
      label: 'dome',
      code: `${writePlan()}\n${writeForms(forms)}\n${code}`,
    });
    const whole: GPUColorTargetState[] = [{ format: color }, { format: velocity }];
    // Drawn over what is there already, which keeps its own distance and its own motion.
    const over = (blend: GPUBlendComponent): GPUColorTargetState[] => [
      { format: color, blend: { color: blend, alpha: blend }, writeMask: 7 },
      { format: velocity, writeMask: 0 },
    ];
    const pipeline = (
      name: string,
      [vertex, fragment]: readonly [string, string],
      targets: GPUColorTargetState[],
      depthStencil: Partial<GPUDepthStencilState>,
      rest: Partial<GPURenderPipelineDescriptor> = {},
      buffers: GPUVertexBufferLayout[] = [],
      groups = [layout]
    ) =>
      device.createRenderPipelineAsync({
        label: `dome ${name}`,
        layout: device.createPipelineLayout({ bindGroupLayouts: groups }),
        vertex: { module, entryPoint: vertex, buffers },
        fragment: { module, entryPoint: fragment, targets },
        depthStencil: {
          format: depth,
          depthWriteEnabled: true,
          depthCompare: 'less',
          ...depthStencil,
        },
        multisample: { count: quality.samples },
        ...rest,
      });
    // Where what does not last lies flush against what does, the latter is the one that shows.
    const behind = { depthBias: 8, depthBiasSlopeScale: 2 };
    const back = { primitive: { cullMode: 'back' } } as const;
    // The far side of the box is drawn, so the figure is still there with the eye inside it.
    const inside = { primitive: { cullMode: 'front' } } as const;
    // Ahead of the scene there is one sample a pixel, and how the hall moves is not taken down.
    const alone = apart ? { ...back, multisample: { count: 1 } } : back;
    const flat: GPUColorTargetState[] = apart ? [{ format: color }, { format: FACING }] : whole;
    const hallFragment = apart ? 'hallApartFragment' : 'hallFragment';
    const [shade, ahead, before, hall, nave, going, figure, sky, motes] = await Promise.all([
      device.createRenderPipelineAsync({
        label: 'dome shade',
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: 'shadeVertex' },
        fragment: { module, entryPoint: 'shadeFragment', targets: [{ format: SHADE }] },
      }),
      device.createRenderPipelineAsync({
        label: 'dome tiles',
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: 'figureVertex' },
        fragment: { module, entryPoint: 'aheadFragment', targets: [{ format: AHEAD }] },
        primitive: { cullMode: 'front' },
      }),
      pipeline(
        'depth',
        ['hallVertex', 'unseen'],
        flat.map((each) => ({ ...each, writeMask: 0 })),
        behind,
        alone,
        [VERTEX_LAYOUT]
      ),
      pipeline(
        'hall',
        ['hallVertex', hallFragment],
        flat,
        { ...behind, depthWriteEnabled: false, depthCompare: 'equal' },
        alone,
        [VERTEX_LAYOUT]
      ),
      pipeline('nave', ['hallVertex', hallFragment], flat, behind, alone, [VERTEX_LAYOUT]),
      pipeline(
        'going',
        ['hallVertex', 'goingFragment'],
        over({ srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }),
        behind,
        back,
        [VERTEX_LAYOUT]
      ),
      apart
        ? device.createRenderPipelineAsync({
            label: 'dome figure',
            layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
            vertex: { module, entryPoint: 'figureVertex' },
            fragment: {
              module,
              entryPoint: 'figureApartFragment',
              targets: [{ format: color }, { format: SHAPE }],
            },
            // It leaves how far off it is where it fills a pixel, for the hall to be left out behind it.
            depthStencil: { format: depth, depthWriteEnabled: true, depthCompare: 'always' },
            ...inside,
          })
        : pipeline('figure', ['figureVertex', 'figureFragment'], whole, {}, inside),
      pipeline('sky', ['skyVertex', 'skyFragment'], whole, {
        depthWriteEnabled: false,
        depthCompare: 'less-equal',
      }),
      pipeline(
        'motes',
        ['moteVertex', 'moteFragment'],
        over({ srcFactor: 'one', dstFactor: 'one' }),
        { depthWriteEnabled: false }
      ),
    ]);
    let laid: Ready['laid'];
    if (apart) {
      const second = device.createBindGroupLayout({
        label: 'dome laid',
        entries: [0, 1, 2, 3].map((binding) => ({
          binding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'unfilterable-float' },
        })),
      });
      const first = device.createBindGroupLayout({
        label: 'dome few',
        entries: [
          { binding: 0, visibility: both, buffer: {} },
          { binding: 2, visibility: both, sampler: {} },
          { binding: 5, visibility: both, texture: { viewDimension: '3d' } },
        ],
      });
      const few = device.createBindGroup({
        layout: first,
        entries: entries.filter(({ binding }) => [0, 2, 5].includes(binding)),
      });
      const groups = [first, second];
      const [hall, figure] = await Promise.all([
        pipeline(
          'hall laid',
          ['hallVertex', 'hallLaidFragment'],
          whole,
          behind,
          back,
          [VERTEX_LAYOUT],
          groups
        ),
        pipeline(
          'figure laid',
          ['figureVertex', 'figureLaidFragment'],
          whole,
          {},
          inside,
          [],
          groups
        ),
      ]);
      laid = { few, layout: second, hall, figure };
    }
    const upload = (label: string, from: Float32Array | Uint32Array, usage: number) => {
      const buffer = device.createBuffer({
        label,
        size: from.byteLength,
        usage: usage | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buffer, 0, from as BufferSource);
      owned.push(buffer);
      return buffer;
    };
    ready = {
      depth: before,
      hall,
      nave,
      going,
      figure,
      sky,
      motes,
      bind,
      laid,
      without: bind(nothing, unshaded),
      ahead,
      shade,
      shadeViews: [0, 1].map((baseArrayLayer) =>
        shades.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1 })
      ),
      vertices: upload('dome vertices', mesh.vertices, GPUBufferUsage.VERTEX),
      indices: upload('dome indices', mesh.indices, GPUBufferUsage.INDEX),
      count: mesh.indices.length,
      fading: mesh.nave,
      form: forms[0]!,
    };
    if (destroyed) for (const each of owned) each.destroy();
  }

  return {
    /** Writes this frame's dome. Returns whether there is one to draw. */
    update(world: World, view: DomeView) {
      active = false;
      if (!started && (world.get(Passage)!.attempt >= 3 || world.get(FloorPlan)!.hasDomes)) {
        started = true;
        load().catch((error: unknown) => console.warn('The dome is unavailable.', error));
      }
      const { current, lamp, twist, lit, dressed } = world.get(Dome)!;
      if (!ready || !current) return false;
      const { place } = current;
      const figure = world.get(Figure)!;
      mat4.fromTranslation(_place, [place.x, 0, place.z]);
      mat4.rotateY(_place, _place, place.facing);
      data.set(mat4.multiply(_matrix, view.viewProjection as Mat4, _place), 0);
      data.set(mat4.multiply(_matrix, view.previousViewProjection as Mat4, _place), PREVIOUS_AT);
      const [ex, ez] = toDome(place, view.eye[0]!, view.eye[2]!);
      data.set([ex, view.eye[1]!, ez, world.get(Time)!.elapsed], 16);
      const [, , width, height] = view.screen;
      data.set([width, height, view.pixel, quality.samples], 20);
      data.set(view.screen, SCREEN_AT);

      const { melt, hour } = current;
      const dawn = smoothstep(0, 0.5, hour);
      const day = smoothstep(0.25, 1, hour);
      data[STAR_MELT_AT] = melt;
      data[DAY_AT] = day;
      writeSun(data, hour, dawn, day);

      const strength = LAMP_POWER * lit * (1 - 0.87 * smoothstep(0.35, 1, dawn)) * (1 - 0.45 * day);
      data.set(
        lamp.map((at, i) => at - data[24 + i]!),
        STEP_AT
      );
      data.set(lamp, 24);
      data[27] = LAMP_RADIUS;
      data.set(
        LAMP_COLOR.map((c) => c * strength),
        28
      );
      data[31] = lit;
      data.set(LAMP_ANCHOR, 32);
      data[35] = twist;

      const wake = world.get(Wake)!.subarray(SLICES);
      let unsettled = 0;
      for (const taken of wake) unsettled = Math.max(unsettled, Math.sin(Math.PI * (taken % 1)));
      data.set(FIGURE_BASE, 36);
      data.set([FIGURE_HEIGHT, 1, 0, unsettled < 1e-3 ? 0 : unsettled, figure.cast], 39);
      // Whoever looks on stands in the light as well.
      data.set([ex, 0, ez, 0], 44);
      const { min, max, band, voxel } = ready.form;
      data.set(min, 48);
      data.set(max, 52);
      data[56] = band;
      data[57] = voxel;
      data.set(wake, WAKE_AT);
      data[NAVE_AT] = Math.min(...current.fall);
      data[NAVE_AT + 1] = Math.max(...current.fall);
      data.set(current.fall, FALL_AT);
      data.set([EXPOSURE, dressed], LOOK_AT);
      data.set(current.dress, DRESS_AT);

      const [bx, by, bz] = FIGURE_BASE;
      const low = [min[0], -(PLINTH_HEIGHT + 0.02) / FIGURE_HEIGHT, min[2]];
      const corners = Array.from({ length: 8 }, (_, i): Vec3 => {
        const [x, y, z] = [0, 1, 2].map((axis) => ((i >> axis) & 1 ? max : low)[axis]!);
        return [bx + x! * FIGURE_HEIGHT, by + y! * FIGURE_HEIGHT, bz + z! * FIGURE_HEIGHT];
      });
      const sun: Vec3 = [data[SUN_AT]!, data[SUN_AT + 1]!, data[SUN_AT + 2]!];
      writeShade(data, SHADE_AT, corners, [lamp[0]!, lamp[1]!, lamp[2]!], true);
      writeShade(data, SHADE_AT + 16, corners, sun, false);
      data.set(writeColumns(bits, lamp, sun), SUN_ACROSS_AT);
      shining[0] = strength > 0;
      shining[1] = sun[1] > -SUN_RADIUS;
      device.queue.writeBuffer(frame, 0, data);
      return (active = true);
    },
    /**
     * Goes in before the scene. Sends a ray ahead for each tile of the screen, then works out the
     * hall and the figure where the scene itself has no room for it.
     */
    prepare(encoder: GPUCommandEncoder) {
      if (!ready || !active) return;
      const { tiles, group, laid, width, height } = fitScreen(ready, data[20]!, data[21]!);
      const clear = (texture: GPUTexture) =>
        ({ view: texture.createView(), loadOp: 'clear', storeOp: 'store' }) as const;
      let pass: GPURenderPassEncoder;
      for (const [light, view] of ready.shadeViews.entries()) {
        if (!shining[light]) continue;
        pass = encoder.beginRenderPass({
          label: 'dome shade',
          colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
        });
        pass.setBindGroup(0, ready.without);
        pass.setPipeline(ready.shade);
        pass.draw(3, 1, 0, light);
        pass.end();
      }
      pass = encoder.beginRenderPass({ label: 'dome tiles', colorAttachments: [clear(tiles)] });
      pass.setViewport(0, 0, width / TILE_PIXELS, height / TILE_PIXELS, 0, 1);
      pass.setBindGroup(0, ready.without);
      pass.setPipeline(ready.ahead);
      pass.draw(36);
      pass.end();
      if (!laid) return;
      // The figure goes first. None of the hall is worked out where the figure hides it.
      const behind = laid.depth.createView();
      pass = encoder.beginRenderPass({
        label: 'dome figure',
        colorAttachments: [clear(laid.figure), clear(laid.shape)],
        depthStencilAttachment: {
          view: behind,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      pass.setBindGroup(0, group);
      pass.setPipeline(ready.figure);
      pass.draw(36);
      pass.end();
      pass = encoder.beginRenderPass({
        label: 'dome hall',
        colorAttachments: [clear(laid.hall), clear(laid.facing)],
        depthStencilAttachment: { view: behind, depthLoadOp: 'load', depthStoreOp: 'discard' },
      });
      pass.setBindGroup(0, group);
      pass.setVertexBuffer(0, ready.vertices);
      pass.setIndexBuffer(ready.indices, 'uint32');
      drawHall(pass, ready);
      pass.end();
    },
    /** Goes in with everything solid. It and the ground it stands on need no other bindings. */
    draw(pass: GPURenderPassEncoder) {
      if (!ready || !active || !screen) return;
      const { going, settled } = standing(ready);
      pass.setBindGroup(0, screen.group);
      pass.setVertexBuffer(0, ready.vertices);
      pass.setIndexBuffer(ready.indices, 'uint32');
      if (ready.laid && screen.laid) {
        pass.setBindGroup(0, ready.laid.few);
        pass.setBindGroup(1, screen.laid.group);
        pass.setPipeline(ready.laid.hall);
        pass.drawIndexed(going ? ready.count : settled);
        pass.setPipeline(ready.laid.figure);
        pass.draw(36);
      } else {
        // The figure goes first here too, and the hall behind it is never worked out.
        pass.setPipeline(ready.figure);
        pass.draw(36);
        drawHall(pass, ready);
      }
      pass.setBindGroup(0, screen.group);
      pass.setPipeline(ready.sky);
      pass.draw(36);
      if (going) {
        pass.setPipeline(ready.going);
        pass.drawIndexed(ready.count - ready.fading, 1, ready.fading);
      }
      pass.setPipeline(ready.motes);
      pass.draw(6, MOTES);
    },
    destroy() {
      destroyed = true;
      clearScreen();
      for (const each of owned) each.destroy();
    },
  };
}
