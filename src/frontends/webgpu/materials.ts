import type { MaterialDescription } from '../../level/catalog.ts';
import type { LoadedTexture, TextureLoader } from './textures.ts';

export type Material = {
  /** Replaced when another copy of one of its images arrives, so read it at each draw. */
  readonly bindGroup: GPUBindGroup;
  /**
   * A material drawn in this one's place, while none of this one's images can be had. It is
   * one that has its images. See streaming.ts.
   */
  standIn?: Material;
  /** Mean surface colour in linear space, what the surface bounces back in the bake. */
  average: [number, number, number];
  tile: number;
  /** The images it draws with, for whoever decides how much of each to fetch. */
  textures: LoadedTexture[];
  /** Lets go of what it holds on the GPU, once nothing draws with it. */
  release: () => void;
};

export const MATERIAL_UNIFORM_FLOATS = 32;

export function createMaterialLayout(device: GPUDevice): GPUBindGroupLayout {
  const texture: GPUBindGroupLayoutEntry['texture'] = { sampleType: 'float' };
  return device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture },
      { binding: 6, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  });
}

export type MaterialFactory = {
  (description: MaterialDescription & { hinges?: Float32Array<ArrayBuffer> }): Material;
  /** Brings on the sharper images that arrived lately a little more. Called once a frame. */
  fade: (now?: number) => void;
};

/** Seconds a sharper image takes to come into focus. */
const FADE = 0.7;
/** Steps to a level of detail that the focus is pulled in. */
const STEPS = 4;

export function createMaterialFactory(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  textures: TextureLoader,
  anisotropy = 8
): MaterialFactory {
  // An image that arrives sharper than the one it replaces is first drawn no sharper than
  // that one was, from its own smaller copies, and comes into focus from there. The sampler
  // holds it back, so no shader knows of it.
  const samplers = new Map<number, GPUSampler>();
  function samplerAt(step: number) {
    let sampler = samplers.get(step);
    if (!sampler) {
      sampler = device.createSampler({
        addressModeU: 'repeat',
        addressModeV: 'repeat',
        minFilter: 'linear',
        magFilter: 'linear',
        mipmapFilter: 'linear',
        maxAnisotropy: anisotropy,
        lodMinClamp: step / STEPS,
      });
      samplers.set(step, sampler);
    }
    return sampler;
  }
  /** Each material coming into focus: from how many levels out, since when, and how to redraw it. */
  const fading = new Map<
    Material,
    { from: number; since: number; step: number; rebind: () => void }
  >();
  const white = textures.solid(1, 1, 1);
  const flatNormal = textures.solid(0.5, 0.5, 1);
  const fixed = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });

  const create = (description: Parameters<MaterialFactory>[0]): Material => {
    const color = description.color ? textures.load(description.color, true) : white;
    // A normal map's mean is no normal. Until it arrives the surface is flat.
    const normal = description.normal
      ? textures.load(description.normal, false, 4, [0.5, 0.5, 1])
      : flatNormal;
    const arm = description.arm ? textures.load(description.arm, false) : undefined;
    const rough =
      arm ?? (description.roughness ? textures.load(description.roughness, false, 1) : white);
    const ao = arm ?? (description.ao ? textures.load(description.ao, false, 1) : white);

    const tint = description.tint ?? [1, 1, 1];
    const metallic = description.metallic ?? 0;
    const data = new Float32Array(MATERIAL_UNIFORM_FLOATS);
    data.set([tint[0], tint[1], tint[2], 1], 0);
    data.set([...(description.emission ?? [0, 0, 0]), description.emissiveKind ?? 0], 4);
    data.set(
      [
        description.roughnessFactor ?? 1,
        // With a packed map the factor scales the map, without one it is the value
        description.arm ? 0 : metallic,
        description.normalScale ?? 1,
        description.aoStrength ?? 1,
      ],
      8
    );
    data.set(description.arm ? [0, 1, 0, 0] : [1, 0, 0, 0], 12);
    data.set([1, 0, 0, 0], 16);
    data.set(description.arm ? [0, 0, description.metallic ?? 1, 0] : [0, 0, 0, 0], 20);
    data.set([description.pattern ?? 0, 1, description.tile ?? 1, description.cutout ? 1 : 0], 24);
    data.set(color.average, 28);
    data[31] = description.hinges ? 1 : 0;
    let hinges = fixed;
    if (description.hinges) {
      hinges = device.createBuffer({
        size: description.hinges.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(hinges, 0, description.hinges);
    }

    const buffer = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buffer, 0, data);

    const sources = [color, normal, rough, ao];
    const bind = (step = 0) =>
      device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: samplerAt(step) },
          ...sources.map((source, i) => ({ binding: 2 + i, resource: source.view })),
          { binding: 6, resource: { buffer: hinges } },
        ],
      });
    let width = color.texture.width;
    const rebind = () => {
      // The colour is what is seen to sharpen. The other maps follow it.
      const sharper = Math.log2(color.texture.width / width);
      width = color.texture.width;
      const held = fading.get(material);
      if (sharper > 0) {
        const left = held ? held.step / STEPS : 0;
        const from = Math.max(sharper, left);
        const fade = { from, since: performance.now(), step: Math.ceil(from * STEPS), rebind };
        fading.set(material, fade);
      }
      own = bind(fading.get(material)?.step);
    };
    let own = bind();
    const material: Material = {
      get bindGroup() {
        return material.standIn?.bindGroup ?? own;
      },
      average: [color.average[0] * tint[0], color.average[1] * tint[1], color.average[2] * tint[2]],
      tile: description.tile ?? 1,
      textures: sources,
      release() {
        for (const source of sources) source.users.delete(rebind);
        fading.delete(material);
        buffer.destroy();
        if (hinges !== fixed) hinges.destroy();
      },
    };
    for (const source of sources) source.users.add(rebind);
    return material;
  };

  return Object.assign(create, {
    fade(now = performance.now()) {
      for (const [material, fade] of fading) {
        const left = fade.from * Math.max(0, 1 - (now - fade.since) / (FADE * 1000));
        const step = Math.ceil(left * STEPS);
        if (step === fade.step) continue;
        fade.step = step;
        if (step === 0) fading.delete(material);
        fade.rebind();
      }
    },
  });
}
