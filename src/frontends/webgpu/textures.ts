export type LoadedTexture = {
  texture: GPUTexture;
  view: GPUTextureView;
  /** Mean colour in linear space, used as the surface's bounce colour. */
  average: [number, number, number];
  /** Called when the texture and its view are replaced by a sharper copy. */
  users: Set<() => void>;
};

/** Counts a piece of loading towards the percentage on the loading screen. */
export type Track = <T>(work: Promise<T>) => Promise<T>;

export type TextureLoader = {
  /** A map with one channel is stored as one, at a quarter of the memory. */
  load: (url: string, srgb: boolean, channels?: 1 | 4) => Promise<LoadedTexture>;
  solid: (r: number, g: number, b: number, a?: number) => LoadedTexture;
  /**
   * Replaces these half-size images with the full ones, or every image, a few at a time
   * while the game runs. The first asked for are the first to arrive.
   */
  sharpen: (only?: Iterable<LoadedTexture>) => Promise<void>;
  /** Whether full-size images are made off the page's thread, cheap enough to ask for in play. */
  streams: boolean;
  /** Full-size images still to arrive. */
  pending: number;
  track: Track;
};

function srgbToLinear(value: number) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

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
    handlers: {
      size: (width: number, height: number) => void;
      tile: (tile: {
        x: number;
        y: number;
        width: number;
        height: number;
        bytesPerRow: number;
        data: Uint8Array<ArrayBuffer>;
      }) => void;
    }
  ) => Promise<void>;
};

export type TextureOptions = {
  /** Where the half-size copy of an image is. Every image is first loaded from there. */
  small?: (url: string) => string;
  /** How many images may be decoded at once. */
  decodes?: number;
  compress?: Compress;
  stream?: Stream;
};

/** Full-size images fetched and uploaded at once while the game is being played. */
const SHARPEN_AT_ONCE = 2;

const DECODE: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };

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
  { small, decodes = Infinity, compress, stream }: TextureOptions = {}
): TextureLoader {
  // A decoded image is many times the size of its file. Holding a hundred of
  // them at once is more than a phone will give a page.
  const decode = createQueue(decodes);
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  const cache = new Map<string, Promise<LoadedTexture>>();
  /** What to fetch to replace a half-size image with the full one. */
  const blurred = new Map<LoadedTexture, { url: string; format: GPUTextureFormat }>();
  /** Those asked for and not yet begun, and what is working through them. */
  const wanted: { url: string; format: GPUTextureFormat; loaded: LoadedTexture }[] = [];
  const idle: (() => void)[] = [];
  let workers = 0;
  const averageCanvas = new OffscreenCanvas(8, 8);
  const averageContext = averageCanvas.getContext('2d', { willReadFrequently: true })!;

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

  async function fetchImage(url: string) {
    const response = await fetch(url);
    // A development server answers for a missing file with the page itself.
    const image = response.headers.get('content-type')?.startsWith('image/');
    if (!response.ok || !image) throw new Error(`Could not load ${url}`);
    return response.blob();
  }

  async function loadImage(url: string, format: GPUTextureFormat): Promise<LoadedTexture> {
    // An image with no half-size copy is loaded as it is.
    const blob = await (small ? fetchImage(small(url)).catch(() => null) : null);
    const average: [number, number, number] = [0, 0, 0];
    // An image keeps its place in the queue until it is a finished texture. Were it to wait
    // for the encoder outside, decoded images would pile up at four times the size they end at.
    const texture = await decode(async () => {
      const bitmap = await createImageBitmap(blob ?? (await fetchImage(url)), DECODE);
      averageContext.drawImage(bitmap, 0, 0, 8, 8);
      const pixels = averageContext.getImageData(0, 0, 8, 8).data;
      for (let i = 0; i < pixels.length; i += 4) {
        average[0] += srgbToLinear(pixels[i]!) / 64;
        average[1] += srgbToLinear(pixels[i + 1]!) / 64;
        average[2] += srgbToLinear(pixels[i + 2]!) / 64;
      }
      try {
        return await upload(bitmap, format, url);
      } finally {
        bitmap.close();
      }
    });

    const loaded = { texture, view: texture.createView(), average, users: new Set<() => void>() };
    if (blob) blurred.set(loaded, { url, format });
    return loaded;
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

  // The full-size copy of an image held in blocks, with nothing but short writes on this
  // thread. Its smaller copies are the half-size image already here, block for block.
  async function streamed(url: string, old: GPUTexture, channels: 1 | 4) {
    let texture: GPUTexture | undefined;
    try {
      await stream!.encode(url, channels, {
        size(width, height) {
          if (width !== old.width * 2 || height !== old.height * 2)
            throw new Error(`${url} is not twice the size of its half-size copy.`);
          texture = device.createTexture({
            label: url,
            size: [width, height],
            format: old.format,
            mipLevelCount: old.mipLevelCount + 1,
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
              { texture, mipLevel: level + 1 },
              size
            );
          }
          device.queue.submit([encoder.finish()]);
        },
        tile({ x, y, width, height, bytesPerRow, data }) {
          device.queue.writeTexture({ texture: texture!, origin: [x, y] }, data, { bytesPerRow }, [
            width,
            height,
          ]);
        },
      });
    } catch (error) {
      texture?.destroy();
      throw error;
    }
    return texture!;
  }

  async function sharper(url: string, format: GPUTextureFormat, old: GPUTexture) {
    // Only an image that was put into blocks has a format other than the one asked for.
    if (stream && old.format !== format) return streamed(url, old, format === 'r8unorm' ? 1 : 4);
    const bitmap = await createImageBitmap(await fetchImage(url), DECODE);
    try {
      return await upload(bitmap, format, url);
    } finally {
      bitmap.close();
    }
  }

  async function work() {
    for (let entry; (entry = wanted.shift());) {
      const { loaded } = entry;
      try {
        const old = loaded.texture;
        loaded.texture = await sharper(entry.url, entry.format, old);
        loaded.view = loaded.texture.createView();
        // Everything that drew with the old copy binds the new one before it goes.
        for (const use of loaded.users) use();
        old.destroy();
      } catch (error) {
        console.warn(`Keeping the half-size copy of ${entry.url}.`, error);
      }
      loader.pending--;
    }
    if (--workers === 0) for (const resolve of idle.splice(0)) resolve();
  }

  const loader: TextureLoader = {
    load(url, srgb, channels = 4) {
      const format = channels === 1 ? 'r8unorm' : srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
      const key = `${url}|${format}`;
      let pending = cache.get(key);
      if (!pending) {
        pending = loader.track(loadImage(url, format));
        cache.set(key, pending);
      }
      return pending;
    },
    sharpen(only = blurred.keys()) {
      for (const loaded of only) {
        const entry = blurred.get(loaded);
        if (!entry) continue;
        blurred.delete(loaded);
        wanted.push({ ...entry, loaded });
        loader.pending++;
      }
      while (workers < SHARPEN_AT_ONCE && workers < wanted.length) {
        workers++;
        void work();
      }
      return workers ? new Promise<void>((resolve) => idle.push(resolve)) : Promise.resolve();
    },
    streams: Boolean(compress && stream),
    pending: 0,
    track: (work) => work,
    solid(r, g, b, a = 1) {
      const texture = device.createTexture({
        size: [1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      const bytes = new Uint8Array([r, g, b, a].map((value) => Math.round(value * 255)));
      device.queue.writeTexture({ texture }, bytes, {}, [1, 1]);
      return { texture, view: texture.createView(), average: [r, g, b], users: new Set() };
    },
  };
  return loader;
}
