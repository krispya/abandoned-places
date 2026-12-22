import type { World } from 'koota';
import { Figure, SLICES, Wake } from '../../figure/traits.ts';
import { FloorPlan, Passage } from '../../level/traits.ts';
import { loadForms, type Form } from './forms.ts';
import type { Quality } from './quality.ts';
import type { Visibility } from './visibility.ts';

const FLOATS = 24 + SLICES;
/** How far its shadow is drawn over the floor. Keep in step with surface.wgsl. */
const SHADOW_SPAN = 4.2;
/** How far along its ray each pixel of the figure is, and the samples of the pixel it covers. */
const SHAPE: GPUTextureFormat = 'rg32float';

type Options = {
  device: GPUDevice;
  quality: Quality;
  frameLayout: GPUBindGroupLayout;
  /** The override constants the light needs, as the scene is given them. */
  constants: Record<string, number>;
  color: GPUTextureFormat;
  velocity: GPUTextureFormat;
  depth: GPUTextureFormat;
};

/**
 * Draws the figure. Nothing is fetched or compiled for it until somebody is well on the way to
 * the room it is found in.
 */
export function createFigure(options: Options) {
  const { device, quality, frameLayout, constants, color, velocity, depth } = options;
  /**
   * A pass with several samples a pixel has no room for working the figure out. There it is
   * worked out in a pass of its own, and its box goes into the scene with that laid on it.
   */
  const apart = quality.samples > 1;
  type Ready = {
    group: GPUBindGroup;
    /** Works the figure out. Where it is laid on afterwards, this is drawn ahead of the scene. */
    figure: GPURenderPipeline;
    laid?: { layout: GPUBindGroupLayout; pipeline: GPURenderPipeline };
    shadow: GPURenderPipeline;
    form: Form;
  };
  /** What was worked out ahead of the scene, at the size the scene has now. */
  let screen:
    | { width: number; height: number; color: GPUTexture; shape: GPUTexture; group: GPUBindGroup }
    | undefined;
  const uniforms = device.createBuffer({
    size: FLOATS * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const data = new Float32Array(FLOATS);
  let ready: Ready | undefined;
  let started = false;
  let destroyed = false;

  async function load() {
    const [{ figure: code }, all] = await Promise.all([
      import('./shaders/index.ts'),
      loadForms(device, quality),
    ]);
    if (destroyed) return;
    // The last is the face close to, which nobody gets near enough to here.
    const forms = all.slice(0, 4);
    const textures = forms.flatMap(({ fine, wide }) => [fine, wide]);
    const module = device.createShaderModule({ label: 'figure', code });
    const layout = device.createBindGroupLayout({
      label: 'figure',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        ...textures.map((_, i) => ({
          binding: 2 + i,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { viewDimension: '3d' } as const,
        })),
      ],
    });
    const group = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: uniforms } },
        {
          binding: 1,
          resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }),
        },
        ...textures.map((texture, i) => ({ binding: 2 + i, resource: texture.createView() })),
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] });
    const steps = quality.name === 'mobile' ? [96, 22] : [150, 40];
    const shared = {
      layout: pipelineLayout,
      multisample: { count: quality.samples },
    };
    const { CELL, GRID_SIZE, DOOR_HEIGHT, DOOR_WIDTH, WALL_HEIGHT, WALL_THICKNESS } = constants;
    const walls = { CELL, GRID_SIZE, DOOR_HEIGHT, DOOR_WIDTH, WALL_HEIGHT, WALL_THICKNESS } as Record<
      string,
      number
    >;
    const worked = {
      ...constants,
      MARCH_STEPS: steps[0]!,
      SHADE_STEPS: steps[1]!,
      SAMPLES: quality.samples,
    };
    // The far side of the box is drawn, so the figure is still there with the eye inside it.
    const box = { cullMode: 'front' } as const;
    const solid = { format: depth, depthWriteEnabled: true, depthCompare: 'less' } as const;
    const laidLayout = device.createBindGroupLayout({
      label: 'figure laid',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
        ...[10, 11].map((binding) => ({
          binding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'unfilterable-float' } as const,
        })),
      ],
    });
    const [figure, shadow, laid] = await Promise.all([
      apart
        ? device.createRenderPipelineAsync({
            label: 'figure apart',
            layout: pipelineLayout,
            vertex: { module, entryPoint: 'vsFigure' },
            fragment: {
              module,
              entryPoint: 'fsFigureApart',
              constants: worked,
              targets: [{ format: color }, { format: SHAPE }],
            },
            primitive: box,
          })
        : device.createRenderPipelineAsync({
            ...shared,
            vertex: { module, entryPoint: 'vsFigure' },
            fragment: {
              module,
              entryPoint: 'fsFigure',
              constants: worked,
              targets: [{ format: color }, { format: velocity }],
            },
            primitive: box,
            depthStencil: solid,
          }),
      device.createRenderPipelineAsync({
        ...shared,
        vertex: { module, entryPoint: 'vsFigureShadow' },
        fragment: {
          module,
          entryPoint: 'fsFigureShadow',
          constants: {
            ...walls,
            PANEL_HALF_SIZE: constants.PANEL_HALF_SIZE!,
            SHADE_STEPS: steps[1]!,
          },
          targets: [
            {
              format: color,
              blend: {
                color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' },
                alpha: { srcFactor: 'zero', dstFactor: 'one' },
              },
            },
            { format: velocity, writeMask: 0 },
          ],
        },
        primitive: { topology: 'triangle-strip' },
        depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'less-equal' },
      }),
      apart
        ? device.createRenderPipelineAsync({
            label: 'figure laid',
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, laidLayout] }),
            multisample: shared.multisample,
            vertex: { module, entryPoint: 'vsFigure' },
            fragment: {
              module,
              entryPoint: 'fsFigureLaid',
              targets: [{ format: color }, { format: velocity }],
            },
            primitive: box,
            depthStencil: solid,
          })
        : undefined,
    ]);
    if (destroyed) return;
    ready = {
      group,
      figure,
      laid: laid && { layout: laidLayout, pipeline: laid },
      shadow,
      form: forms[0]!,
    };
  }

  function clearScreen() {
    screen?.color.destroy();
    screen?.shape.destroy();
    screen = undefined;
  }

  function fitScreen(layout: GPUBindGroupLayout, width: number, height: number) {
    if (screen?.width === width && screen.height === height) return screen;
    clearScreen();
    const target = (label: string, format: GPUTextureFormat) =>
      device.createTexture({
        label: `figure ${label}`,
        size: [width, height],
        format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      });
    const laid = target('laid', color);
    const shape = target('shape', SHAPE);
    const group = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: uniforms } },
        { binding: 10, resource: laid.createView() },
        { binding: 11, resource: shape.createView() },
      ],
    });
    return (screen = { width, height, color: laid, shape, group });
  }

  let visible = false;
  let shaded = false;
  return {
    /** Writes this frame's figure. `pixel` is the angle one pixel of the scene covers. */
    update(world: World, pixel: number, { visible: inView }: Pick<Visibility, 'visible'>) {
      visible = shaded = false;
      if (!started && (world.get(Passage)!.attempt >= 3 || world.get(FloorPlan)!.hasDomes)) {
        started = true;
        load().catch((error: unknown) => console.warn('The figure is unavailable.', error));
      }
      const figure = world.get(Figure)!;
      if (!ready || !figure.present || figure.dome) return;
      const [x, y, z] = figure.position;
      const { height } = figure;
      const half = 0.64 * height;
      visible = inView(x, y + 0.55 * height, z, half, half, half);
      shaded = figure.light[3] > 0 && inView(x, 0, z, SHADOW_SPAN, 0, SHADOW_SPAN);
      if (!visible && !shaded) return;
      const wake = world.get(Wake)!.subarray(SLICES);
      let unsettled = 0;
      for (const taken of wake) unsettled = Math.max(unsettled, Math.sin(Math.PI * (taken % 1)));
      const { min, max, band, voxel } = ready.form;
      data.set([x, y, z, height], 0);
      data.set(
        [
          Math.cos(figure.facing),
          Math.sin(figure.facing),
          unsettled < 1e-3 ? 0 : unsettled,
          figure.cast,
        ],
        4
      );
      data.set(min, 8);
      data.set(max, 12);
      data.set([band, voxel, pixel], 16);
      data.set(figure.light, 20);
      data.set(wake, 24);
      device.queue.writeBuffer(uniforms, 0, data);
    },
    /**
     * Goes in just before the scene, once the light it stands in is settled. Works the figure out
     * where the scene itself has no room for it. `frame` is the scene's own bindings.
     */
    prepare(encoder: GPUCommandEncoder, frame: GPUBindGroup, width: number, height: number) {
      if (!ready?.laid || !visible) return;
      const { color: laid, shape } = fitScreen(ready.laid.layout, width, height);
      const clear = (texture: GPUTexture) =>
        ({ view: texture.createView(), loadOp: 'clear', storeOp: 'store' }) as const;
      const pass = encoder.beginRenderPass({
        label: 'figure',
        colorAttachments: [clear(laid), clear(shape)],
      });
      pass.setBindGroup(0, frame);
      pass.setBindGroup(1, ready.group);
      pass.setPipeline(ready.figure);
      pass.draw(36);
      pass.end();
    },
    /** Goes in after everything opaque. Takes the scene's own bindings in group 0. */
    draw(pass: GPURenderPassEncoder) {
      if (!ready || !visible) return;
      if (!ready.laid) {
        pass.setBindGroup(1, ready.group);
        pass.setPipeline(ready.figure);
      } else if (screen) {
        pass.setBindGroup(1, screen.group);
        pass.setPipeline(ready.laid.pipeline);
      } else return;
      pass.draw(36);
    },
    /** Darkens the floor, so it goes in after the floor and before anything seen through air. */
    drawShadow(pass: GPURenderPassEncoder) {
      if (!ready || !shaded) return;
      pass.setBindGroup(1, ready.group);
      pass.setPipeline(ready.shadow);
      pass.draw(4);
    },
    destroy() {
      destroyed = true;
      clearScreen();
      uniforms.destroy();
    },
  };
}
