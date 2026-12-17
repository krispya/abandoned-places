import postShader from './shaders/post.wgsl?raw';

export type LoadedTexture = {
  texture: GPUTexture;
  view: GPUTextureView;
  /** Mean colour in linear space, used as the surface's bounce colour. */
  average: [number, number, number];
};

export type TextureLoader = {
  load: (url: string, srgb: boolean) => Promise<LoadedTexture>;
  solid: (r: number, g: number, b: number, a?: number) => LoadedTexture;
};

function srgbToLinear(value: number) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function createTextureLoader(device: GPUDevice): TextureLoader {
  const module = device.createShaderModule({ code: postShader });
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  const cache = new Map<string, Promise<LoadedTexture>>();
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

  async function loadImage(url: string, srgb: boolean): Promise<LoadedTexture> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url}`);
    const bitmap = await createImageBitmap(await response.blob(), {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
    const size = [bitmap.width, bitmap.height];
    const texture = device.createTexture({
      size,
      format: srgb ? 'rgba8unorm-srgb' : 'rgba8unorm',
      mipLevelCount: Math.floor(Math.log2(Math.max(bitmap.width, bitmap.height))) + 1,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture }, size);
    generateMips(texture);

    averageContext.drawImage(bitmap, 0, 0, 8, 8);
    const pixels = averageContext.getImageData(0, 0, 8, 8).data;
    const average: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      average[0] += srgbToLinear(pixels[i]!) / 64;
      average[1] += srgbToLinear(pixels[i + 1]!) / 64;
      average[2] += srgbToLinear(pixels[i + 2]!) / 64;
    }
    bitmap.close();

    return { texture, view: texture.createView(), average };
  }

  return {
    load(url, srgb) {
      const key = `${url}|${srgb}`;
      let pending = cache.get(key);
      if (!pending) {
        pending = loadImage(url, srgb);
        cache.set(key, pending);
      }
      return pending;
    },
    solid(r, g, b, a = 1) {
      const texture = device.createTexture({
        size: [1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      const bytes = new Uint8Array([r, g, b, a].map((value) => Math.round(value * 255)));
      device.queue.writeTexture({ texture }, bytes, {}, [1, 1]);
      return { texture, view: texture.createView(), average: [r, g, b] };
    },
  };
}
