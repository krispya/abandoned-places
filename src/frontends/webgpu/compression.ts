import { ASTC4x4Encoder, EACR11Encoder } from 'gputex';

export type Compressor = ReturnType<typeof createCompressor>;

/** Whether this GPU samples the block format a phone's hardware is built around. */
export function canCompress(device: GPUDevice) {
  return device.features.has('texture-compression-astc');
}

/**
 * Re-encodes an image on the GPU into blocks it can sample directly, at a quarter of the
 * memory, in a few milliseconds. The files stay the JPEGs they were: nothing more is sent
 * over the network. One image is encoded at a time, because an encoder keeps a single set
 * of buffers.
 */
export function createCompressor(device: GPUDevice) {
  const colour = new ASTC4x4Encoder({ device });
  // A one-channel map takes half as much again in ETC2's format for one.
  const single = device.features.has('texture-compression-etc2')
    ? new EACR11Encoder({ device })
    : null;
  let last: Promise<unknown> = Promise.resolve();

  async function encode(source: GPUTexture, srgb: boolean, channels: 1 | 4, label: string) {
    const encoder = channels === 1 ? single! : colour;
    const { levels } = await encoder.encodeMipChainFromTexture(source, { opaque: true });
    const texture = device.createTexture({
      label,
      size: [source.width, source.height],
      format: encoder.gpuTextureFormat({ colorSpace: srgb ? 'srgb' : 'linear' }),
      mipLevelCount: levels.length,
      // Its blocks become the smaller copies of the full-size image, should one arrive.
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
    });
    levels.forEach((level, mipLevel) => {
      // A level smaller than a block is still stored as one whole block.
      device.queue.writeTexture(
        { texture, mipLevel },
        level.data as Uint8Array<ArrayBuffer>,
        { bytesPerRow: (level.paddedWidth / 4) * encoder.bytesPerBlock },
        [level.paddedWidth, level.paddedHeight]
      );
    });
    return texture;
  }

  return {
    /** Whether a map with one channel can be kept as one. Without it, such a map is left as it is. */
    single: single !== null,
    /**
     * Takes an `rgba8unorm` image with its smaller copies and returns the same in blocks.
     * The image is still the caller's to destroy.
     */
    encode(source: GPUTexture, srgb: boolean, channels: 1 | 4, label: string) {
      const next = last.then(() => encode(source, srgb, channels, label));
      last = next.catch(() => {});
      return next;
    },
  };
}
