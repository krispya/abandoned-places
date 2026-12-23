import { imageEntry, imageRungs, type Rung } from '../../stream/assets.ts';
import { fetchKept, forget, type Heard } from '../../stream/cache.ts';
import { LostError } from './texture-stream.ts';

export type LoadedTexture = {
  texture: GPUTexture;
  view: GPUTextureView;
  /** Mean colour in linear space, used as the surface's bounce colour. */
  average: [number, number, number];
  /** Called when the texture and its view are replaced by another copy. */
  users: Set<() => void>;
  /**
   * How much of the image is here: 0 while it is one colour, 1 with its smallest copy and so
   * on up its rungs.
   */
  level: number;
  /** What whoever schedules the fetching knows it by, and its copies, smallest first. */
  id?: string;
  rungs: Rung[];
  /** Pixels across and down the whole image, where it is known. */
  size?: [number, number];
};

export type TextureLoader = {
  /**
   * An image by its path in the manifest. It comes back at once as its mean colour, or
   * `flat` where the mean would mean nothing, and `set` brings in a copy of it. A map with
   * one channel is stored as one, at a quarter of the memory.
   */
  load: (
    path: string,
    srgb: boolean,
    channels?: 1 | 4,
    flat?: [number, number, number]
  ) => LoadedTexture;
  solid: (r: number, g: number, b: number, a?: number) => LoadedTexture;
  /**
   * Draws with the copy at a level from then on. A bigger one is fetched. A smaller one is
   * cut from the copy already held, where it can be, and what that held is given back.
   */
  set: (loaded: LoadedTexture, level: number, signal?: AbortSignal, heard?: Heard) => Promise<void>;
  /** Roughly the bytes an image takes on the GPU as it is held now, or would at a level. */
  bytes: (loaded: LoadedTexture, level?: number) => number;
  /** Every image asked for so far. */
  images: () => Iterable<LoadedTexture>;
};

/** Keeps images in blocks the GPU samples directly. See compression.ts. */
export type Compress = {
  /** Whether a map with one channel can be kept as one. */
  single: boolean;
  /** Takes an `rgba8unorm` image with its smaller copies and returns the same in blocks. */
  encode: (source: GPUTexture, srgb: boolean, channels: 1 | 4, label: string) => Promise<GPUTexture>;
};

/** Makes the blocks of a full-size image somewhere else. See texture-stream.ts. */
export type Stream = {
  encode: (
    url: string,
    channels: 1 | 4,
    srgb: boolean,
    /** The size of the copy already held, whose smaller copies the new one keeps. */
    held: [number, number],
    handlers: {
      size: (width: number, height: number) => void;
      tile: (tile: {
        level: number;
        x: number;
        y: number;
        width: number;
        height: number;
        bytesPerRow: number;
        data: Uint8Array<ArrayBuffer>;
      }) => void;
      heard?: Heard;
    },
    signal?: AbortSignal
  ) => Promise<void>;
};

export type TextureOptions = {
  /** The folder the manifest's paths are relative to. */
  base?: string;
  /** How many images may be decoded at once. */
  decodes?: number;
  compress?: Compress;
  stream?: Stream;
};

const DECODE: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
/** The longest side of an image's smallest copy. See scripts/pack-assets.mjs. */
const SMALLEST = 256;
/** Whether a format keeps its texels in blocks of four by four. */
const inBlocks = (format: GPUTextureFormat) => /^(astc|bc|etc|eac)/.test(format);

/** Runs at most `limit` tasks at a time, in the order they were asked for. */
function createQueue(limit: number) {
  const waiting: (() => void)[] = [];
  let running = 0;
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    // A finished task hands its place straight to whoever has waited longest.
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

export function createTextureLoader(
  device: GPUDevice,
  module: GPUShaderModule,
  { base = '', decodes = Infinity, compress, stream }: TextureOptions = {}
): TextureLoader {
  // A decoded image is many times the size of its file. Holding a hundred of
  // them at once is more than a phone will give a page.
  const decode = createQueue(decodes);
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  const cache = new Map<string, LoadedTexture>();
  /** The format each image was asked for in. One kept in blocks has another. */
  const formats = new Map<LoadedTexture, GPUTextureFormat>();
  /** What is being done to each image, so that one change waits for the last. */
  const busy = new Map<LoadedTexture, Promise<void>>();

  function mipPipeline(format: GPUTextureFormat) {
    let pipeline = pipelines.get(format);
    if (!pipeline) {
      pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fsCopy', targets: [{ format }] },
      });
      pipelines.set(format, pipeline);
    }
    return pipeline;
  }

  function generateMips(texture: GPUTexture, format = texture.format) {
    const pipeline = mipPipeline(format);
    const encoder = device.createCommandEncoder();
    for (let level = 1; level < texture.mipLevelCount; level++) {
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          {
            binding: 1,
            resource: texture.createView({ format, baseMipLevel: level - 1, mipLevelCount: 1 }),
          },
          { binding: 2, resource: sampler },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: texture.createView({ format, baseMipLevel: level, mipLevelCount: 1 }),
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3);
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
  }

  async function fetchImage(url: string, signal?: AbortSignal, heard?: Heard) {
    const response = await fetchKept(url, signal, heard);
    // A development server answers for a missing file with the page itself.
    const image = response.headers.get('content-type')?.startsWith('image/');
    if (!response.ok || !image) throw new Error(`Could not load ${url}`);
    return response.blob();
  }

  // The image as the GPU first holds it, with its smaller copies. `stored` is the format of
  // its bytes, and `seen` the one they are averaged in: the same, unless the bytes are sRGB
  // and must be read as they are.
  function uploadPlain(bitmap: ImageBitmap, stored: GPUTextureFormat, seen = stored) {
    const size = [bitmap.width, bitmap.height];
    const texture = device.createTexture({
      size,
      format: stored,
      viewFormats: seen === stored ? [] : [seen],
      mipLevelCount: Math.floor(Math.log2(Math.max(bitmap.width, bitmap.height))) + 1,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture }, size);
    generateMips(texture, seen);
    return texture;
  }

  async function upload(bitmap: ImageBitmap, format: GPUTextureFormat, url: string) {
    const channels = format === 'r8unorm' ? 1 : 4;
    // A block format wants whole blocks across the image.
    const fits = bitmap.width % 4 === 0 && bitmap.height % 4 === 0;
    if (compress && fits && (channels === 4 || compress.single)) {
      const srgb = format === 'rgba8unorm-srgb';
      // The encoder reads the bytes as they are stored. The smaller copies are still
      // averaged as light, through a view that knows the bytes are sRGB.
      const source = uploadPlain(bitmap, 'rgba8unorm', srgb ? format : 'rgba8unorm');
      try {
        return await compress.encode(source, srgb, channels, url);
      } catch (error) {
        console.warn('Keeping the textures as they are decoded.', error);
        compress = undefined;
      } finally {
        source.destroy();
      }
    }
    return uploadPlain(bitmap, format);
  }

  // A bigger copy of an image held in blocks, with nothing but short writes on this thread.
  // Its smaller copies are the image already here, block for block.
  async function streamed(
    url: string,
    old: GPUTexture,
    channels: 1 | 4,
    srgb: boolean,
    signal?: AbortSignal,
    heard?: Heard
  ) {
    let texture: GPUTexture | undefined;
    try {
      await stream!.encode(
        url,
        channels,
        srgb,
        [old.width, old.height],
        {
          size(width, height) {
            const doublings = Math.log2(width / old.width);
            if (!Number.isInteger(doublings) || doublings < 1 || height !== old.height << doublings)
              throw new Error(`${url} is not the copy already held, doubled.`);
            texture = device.createTexture({
              label: url,
              size: [width, height],
              format: old.format,
              mipLevelCount: old.mipLevelCount + doublings,
              usage:
                GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
            });
            const encoder = device.createCommandEncoder();
            for (let level = 0; level < old.mipLevelCount; level++) {
              // A level smaller than a block is still stored as one whole block.
              const size = [old.width, old.height].map(
                (side) => Math.ceil(Math.max(1, side >> level) / 4) * 4
              );
              encoder.copyTextureToTexture(
                { texture: old, mipLevel: level },
                { texture, mipLevel: level + doublings },
                size
              );
            }
            device.queue.submit([encoder.finish()]);
          },
          tile({ level, x, y, width, height, bytesPerRow, data }) {
            device.queue.writeTexture(
              { texture: texture!, mipLevel: level, origin: [x, y] },
              data,
              { bytesPerRow },
              [width, height]
            );
          },
          heard,
        },
        signal
      );
    } catch (error) {
      texture?.destroy();
      throw error;
    }
    return texture!;
  }

  async function fetched(loaded: LoadedTexture, level: number, signal?: AbortSignal, heard?: Heard) {
    const format = formats.get(loaded)!;
    const url = base + loaded.rungs[level - 1]!.url;
    const old = loaded.texture;
    // Only an image that was put into blocks has a format other than the one asked for, and
    // only a bigger copy of it can keep its blocks as the smaller copies.
    if (stream && level > loaded.level && loaded.level > 0 && old.format !== format) {
      try {
        const srgb = format === 'rgba8unorm-srgb';
        return await streamed(url, old, format === 'r8unorm' ? 1 : 4, srgb, signal, heard);
      } catch (error) {
        // Sent for from here it would be lost again, or wanted no more than it is now.
        if (signal?.aborted || error instanceof LostError) throw error;
        console.warn(`Encoding ${url} on the page.`, error);
      }
    }
    const blob = await fetchImage(url, signal, heard);
    // An image keeps its place in the queue until it is a finished texture. Were it to wait
    // for the encoder outside, decoded images would pile up at four times the size they end at.
    return decode(async () => {
      signal?.throwIfAborted();
      const bitmap = await createImageBitmap(blob, DECODE).catch(async (error) => {
        // A kept copy that will not decode is no use kept.
        await forget(url);
        throw error;
      });
      try {
        return await upload(bitmap, format, url);
      } finally {
        bitmap.close();
      }
    });
  }

  // A smaller copy of an image, made of the smaller copies the one held already has. Nothing
  // is fetched or decoded. Undefined where the sizes do not come out whole.
  function shrunk(loaded: LoadedTexture, level: number) {
    const old = loaded.texture;
    const drop =
      level === 1
        ? Math.round(Math.log2(Math.max(old.width, old.height) / SMALLEST))
        : loaded.level - level;
    if (drop < 1 || drop >= old.mipLevelCount) return undefined;
    const side = (length: number, mip: number) => Math.max(1, length >> mip);
    const blocks = inBlocks(old.format);
    // A block format wants whole blocks across the image, and stores a smaller level as whole blocks too.
    const stored = (length: number, mip: number) =>
      blocks ? Math.ceil(side(length, mip) / 4) * 4 : side(length, mip);
    const size = [side(old.width, drop), side(old.height, drop)];
    if (blocks && size.some((length) => length % 4)) return undefined;
    const texture = device.createTexture({
      label: old.label,
      size,
      format: old.format,
      mipLevelCount: old.mipLevelCount - drop,
      usage: old.usage,
    });
    const encoder = device.createCommandEncoder();
    for (let mip = 0; mip < texture.mipLevelCount; mip++)
      encoder.copyTextureToTexture(
        { texture: old, mipLevel: mip + drop },
        { texture, mipLevel: mip },
        [stored(old.width, mip + drop), stored(old.height, mip + drop)]
      );
    device.queue.submit([encoder.finish()]);
    return texture;
  }

  async function change(loaded: LoadedTexture, level: number, signal?: AbortSignal, heard?: Heard) {
    if (level === loaded.level || level < 1 || level > loaded.rungs.length) return;
    const texture =
      (level < loaded.level && shrunk(loaded, level)) ||
      (await fetched(loaded, level, signal, heard));
    if (signal?.aborted) {
      texture.destroy();
      throw new Error('Stopped.');
    }
    const old = loaded.texture;
    loaded.texture = texture;
    loaded.view = texture.createView();
    loaded.level = level;
    // Everything that drew with the old copy binds the new one before it goes.
    for (const use of loaded.users) use();
    old.destroy();
  }

  function pixel(format: GPUTextureFormat, bytes: number[]) {
    const texture = device.createTexture({
      size: [1, 1],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture }, new Uint8Array(bytes), {}, [1, 1]);
    return texture;
  }

  return {
    load(path, srgb, channels = 4, flat) {
      const format = channels === 1 ? 'r8unorm' : srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
      const key = `${path}|${format}`;
      let loaded = cache.get(key);
      if (!loaded) {
        const entry = imageEntry(path);
        if (!entry) console.warn(`${path} is not in the manifest. Run scripts/pack-assets.mjs.`);
        // Until a copy arrives the image is one pixel of its mean colour.
        const mean = flat?.map((value) => Math.round(value * 255)) ?? entry?.mean ?? [128, 128, 128];
        const texture = pixel(format, channels === 1 ? [mean[0]!] : [...mean, 255]);
        loaded = {
          texture,
          view: texture.createView(),
          average: entry?.average ?? [0.2, 0.2, 0.2],
          users: new Set(),
          level: 0,
          id: key,
          rungs: imageRungs(path),
          size: entry?.size,
        };
        formats.set(loaded, format);
        cache.set(key, loaded);
      }
      return loaded;
    },
    set(loaded, level, signal, heard) {
      const next = (busy.get(loaded) ?? Promise.resolve())
        .catch(() => {})
        .then(() => change(loaded, level, signal, heard));
      busy.set(loaded, next);
      return next;
    },
    bytes(loaded, level = loaded.level) {
      const { texture, size, rungs } = loaded;
      let { width, height } = texture;
      let small = texture.format === 'r8unorm' || inBlocks(texture.format);
      if (level !== loaded.level && level > 0 && size) {
        // What has yet to arrive will be put into blocks if anything is.
        if (loaded.level === 0) small ||= !!compress;
        // Each copy is half the one above it, down to the smallest, which is halved until it fits.
        let halvings = Math.max(0, rungs.length - level);
        if (level === 1 && rungs.length > 1)
          halvings = Math.max(0, Math.ceil(Math.log2(Math.max(...size) / SMALLEST)));
        [width, height] = [size[0] >> halvings, size[1] >> halvings];
      }
      // The smaller copies add a third.
      return width * height * (small ? 1 : 4) * (width > 1 ? 4 / 3 : 1);
    },
    images: () => cache.values(),
    solid(r, g, b, a = 1) {
      const texture = pixel(
        'rgba8unorm',
        [r, g, b, a].map((value) => Math.round(value * 255))
      );
      return {
        texture,
        view: texture.createView(),
        average: [r, g, b],
        users: new Set(),
        level: 0,
        rungs: [],
      };
    },
  };
}
