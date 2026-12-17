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
  /** Replaces every half-size image with the full one, a few at a time, while the game runs. */
  sharpen: () => Promise<void>;
  /** Full-size images still to arrive. */
  pending: number;
  track: Track;
};

function srgbToLinear(value: number) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export type TextureOptions = {
  /** Where the half-size copy of an image is. Every image is first loaded from there. */
  small?: (url: string) => string;
  /** How many images may be decoded at once. */
  decodes?: number;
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
  { small, decodes = Infinity }: TextureOptions = {}
): TextureLoader {
  // A decoded image is many times the size of its file. Holding a hundred of
  // them at once is more than a phone will give a page.
  const decode = createQueue(decodes);
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  const cache = new Map<string, Promise<LoadedTexture>>();
  /** What to fetch to replace a half-size image with the full one. */
  const blurred: { url: string; format: GPUTextureFormat; loaded: LoadedTexture }[] = [];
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

  function generateMips(texture: GPUTexture) {
    const pipeline = mipPipeline(texture.format);
    const encoder = device.createCommandEncoder();
    for (let level = 1; level < texture.mipLevelCount; level++) {
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 1, resource: texture.createView({ baseMipLevel: level - 1, mipLevelCount: 1 }) },
          { binding: 2, resource: sampler },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: texture.createView({ baseMipLevel: level, mipLevelCount: 1 }),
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
    const bitmap = await decode(async () =>
      createImageBitmap(blob ?? (await fetchImage(url)), DECODE)
    );
    const texture = upload(bitmap, format);

    averageContext.drawImage(bitmap, 0, 0, 8, 8);
    const pixels = averageContext.getImageData(0, 0, 8, 8).data;
    const average: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      average[0] += srgbToLinear(pixels[i]!) / 64;
      average[1] += srgbToLinear(pixels[i + 1]!) / 64;
      average[2] += srgbToLinear(pixels[i + 2]!) / 64;
    }
    bitmap.close();

    const loaded = { texture, view: texture.createView(), average, users: new Set<() => void>() };
    if (blob) blurred.push({ url, format, loaded });
    return loaded;
  }

  function upload(bitmap: ImageBitmap, format: GPUTextureFormat) {
    const size = [bitmap.width, bitmap.height];
    const texture = device.createTexture({
      size,
      format,
      mipLevelCount: Math.floor(Math.log2(Math.max(bitmap.width, bitmap.height))) + 1,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture }, size);
    generateMips(texture);
    return texture;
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
    async sharpen() {
      const waiting = blurred.splice(0);
      loader.pending += waiting.length;
      const next = async (): Promise<void> => {
        const entry = waiting.shift();
        if (!entry) return;
        const { loaded } = entry;
        try {
          const bitmap = await createImageBitmap(await fetchImage(entry.url), DECODE);
          const old = loaded.texture;
          loaded.texture = upload(bitmap, entry.format);
          loaded.view = loaded.texture.createView();
          bitmap.close();
          // Everything that drew with the old copy binds the new one before it goes.
          for (const use of loaded.users) use();
          old.destroy();
        } catch (error) {
          console.warn(`Keeping the half-size copy of ${entry.url}.`, error);
        }
        loader.pending--;
        return next();
      };
      await Promise.all(Array.from({ length: SHARPEN_AT_ONCE }, next));
    },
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
