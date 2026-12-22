import { Downsampler } from '@pmndrs/downsampler/webgpu';

/**
 * The photographed stones the hall's shaders mix into what they work out, in the order of
 * their layers. See scripts/bake-stones.mjs for where each comes from.
 */
export const STONES = [
  'marble',
  'verde',
  'rosso',
  'onyx',
  'limestone',
  'plaster',
  'granite',
] as const;

/** Every stone's colour in one texture and every stone's relief in another, a stone to a layer. */
export type Stones = {
  color: GPUTexture;
  relief: GPUTexture;
};

async function loadPicture(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  // The pixels are wanted as they are in the file, and a relief is not a colour to be corrected.
  return createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
}

export async function loadStones(device: GPUDevice): Promise<Stones> {
  const base = `${import.meta.env.BASE_URL}assets/stones/`;
  const pictures = await Promise.all(
    STONES.flatMap((name) => [
      loadPicture(`${base}${name}.jpg`),
      loadPicture(`${base}${name}.relief.jpg`),
    ])
  );
  const { width, height } = pictures[0]!;
  const create = (label: string, format: GPUTextureFormat) =>
    device.createTexture({
      label,
      size: [width, height, STONES.length],
      format,
      mipLevelCount: Math.floor(Math.log2(Math.max(width, height))) + 1,
      // A picture is copied in by drawing it, and the smaller copies of it are drawn or written too.
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT |
        (format === 'rgba8unorm' ? GPUTextureUsage.STORAGE_BINDING : 0),
    });
  const color = create('stone colours', 'rgba8unorm-srgb');
  const relief = create('stone reliefs', 'rgba8unorm');
  pictures.forEach((picture, i) => {
    device.queue.copyExternalImageToTexture(
      { source: picture },
      { texture: i % 2 === 0 ? color : relief, origin: [0, 0, i >> 1] },
      [width, height]
    );
    picture.close();
  });
  const downsampler = new Downsampler(device);
  downsampler.generate(color);
  downsampler.generate(relief);
  return { color, relief };
}
