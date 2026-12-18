import type { MaterialDescription } from '../../level/catalog.ts';
import type { LoadedTexture, TextureLoader } from './textures.ts';

export type Material = {
  /** Replaced when one of its textures arrives at full size, so read it at each draw. */
  bindGroup: GPUBindGroup;
  /** Mean surface colour in linear space, what the surface bounces back in the bake. */
  average: [number, number, number];
  tile: number;
  /** The images it draws with, for whoever decides which deserve their full size. */
  textures: LoadedTexture[];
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

export type MaterialFactory = (
  description: MaterialDescription & { hinges?: Float32Array<ArrayBuffer> }
) => Promise<Material>;

export function createMaterialFactory(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  textures: TextureLoader,
  anisotropy = 8
): MaterialFactory {
  const sampler = device.createSampler({
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
    maxAnisotropy: anisotropy,
  });
  const white = textures.solid(1, 1, 1);
  const flatNormal = textures.solid(0.5, 0.5, 1);
  const fixed = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });

  return async (description) => {
    const pending: Promise<LoadedTexture>[] = [
      description.color ? textures.load(description.color, true) : Promise.resolve(white),
      description.normal ? textures.load(description.normal, false) : Promise.resolve(flatNormal),
    ];
    if (description.arm) {
      const arm = textures.load(description.arm, false);
      pending.push(arm, arm);
    } else {
      pending.push(
        description.roughness
          ? textures.load(description.roughness, false, 1)
          : Promise.resolve(white),
        description.ao ? textures.load(description.ao, false, 1) : Promise.resolve(white)
      );
    }
    const [color, normal, rough, ao] = (await Promise.all(pending)) as [
      LoadedTexture,
      LoadedTexture,
      LoadedTexture,
      LoadedTexture,
    ];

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
    const bind = () =>
      device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: sampler },
          ...sources.map((source, i) => ({ binding: 2 + i, resource: source.view })),
          { binding: 6, resource: { buffer: hinges } },
        ],
      });
    const material: Material = {
      bindGroup: bind(),
      average: [color.average[0] * tint[0], color.average[1] * tint[1], color.average[2] * tint[2]],
      tile: description.tile ?? 1,
      textures: sources,
    };
    const rebind = () => (material.bindGroup = bind());
    for (const source of sources) source.users.add(rebind);
    return material;
  };
}
