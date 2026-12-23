import { ASTC4x4Encoder, EACR11Encoder } from 'gputex';
import { fetchKept, forget } from '../../stream/cache.ts';
import type { StreamReply, StreamRequest, StreamStop } from './texture-stream.ts';

// The worker's half of texture-stream.ts. It fetches what it is asked for all at once, so that
// a file slow to come holds up no other. Then one image at a time, in the order they arrive: decode it, hand
// it to this worker's own GPU device, and encode it tile by tile into the blocks the page's
// device samples. Where the page holds a copy less than half its size, the levels between
// the two are made here as well, each from the one above. Nothing here touches the page's
// thread, and each piece of GPU work is short enough for a frame to be drawn between two.

type Scope = {
  onmessage: ((event: MessageEvent<StreamRequest | StreamStop>) => void) | null;
  postMessage: (message: StreamReply, transfer?: Transferable[]) => void;
};
const scope = self as unknown as Scope;

const DECODE: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };

const setup = (async () => {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter in a worker.');
  const optional: GPUFeatureName[] = [
    'texture-compression-astc',
    'texture-compression-etc2',
    'shader-f16',
  ];
  const device = await adapter.requestDevice({
    requiredFeatures: optional.filter((feature) => adapter.features.has(feature)),
  });
  return {
    device,
    colour: new ASTC4x4Encoder({ device }),
    // The page keeps a one-channel map in ETC2's format wherever it can, and asks for the same.
    single: device.features.has('texture-compression-etc2') ? new EACR11Encoder({ device }) : null,
    scratch: new Map<string, GPUTexture>(),
    halve: createHalver(device),
  };
})();

const HALVE = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var filtering: sampler;
@vertex fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(index & 1u) * 4 - 1), f32(i32(index >> 1u) * 4 - 1), 0.0, 1.0);
}
@fragment fn fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(source)) * 0.5;
  return textureSampleLevel(source, filtering, at.xy / size, 0.0);
}`;

/** Draws an image into one half its size, averaging as light where its bytes are sRGB. */
function createHalver(device: GPUDevice) {
  const module = device.createShaderModule({ code: HALVE });
  const filtering = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  return (source: GPUTexture, srgb: boolean) => {
    const format: GPUTextureFormat = srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
    let pipeline = pipelines.get(format);
    if (!pipeline) {
      pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module },
        fragment: { module, targets: [{ format }] },
      });
      pipelines.set(format, pipeline);
    }
    const half = createImage(device, Math.max(1, source.width >> 1), Math.max(1, source.height >> 1));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: half.createView({ format }), loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: source.createView({ format }) },
          { binding: 1, resource: filtering },
        ],
      })
    );
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    return half;
  };
}

/** An image as it is decoded, which can also be read as sRGB. */
function createImage(device: GPUDevice, width: number, height: number) {
  return device.createTexture({
    size: [width, height],
    format: 'rgba8unorm',
    viewFormats: ['rgba8unorm-srgb'],
    usage:
      GPUTextureUsage.COPY_SRC |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT |
      GPUTextureUsage.TEXTURE_BINDING,
  });
}

async function fetchFile({ id, url }: StreamRequest, signal: AbortSignal) {
  const response = await fetchKept(url, signal, (heard, last) =>
    scope.postMessage({ id, heard, last })
  );
  // A development server answers for a missing file with the page itself.
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
    throw new Error(`Could not load ${url}`);
  return response.blob();
}

async function encode(
  { id, url, channels, srgb, held, tile, pause }: StreamRequest,
  file: Blob,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const { device, colour, single, scratch, halve } = await setup;
  const encoder = channels === 1 ? single : colour;
  if (!encoder) throw new Error('No encoder for a map with one channel.');
  const bitmap = await createImageBitmap(file, DECODE).catch(async (error) => {
    await forget(url);
    throw error;
  });
  const { width, height } = bitmap;
  // A shader or a texture the GPU turns down makes black pixels and says nothing. Its errors
  // are gathered here, so that the page hears of it and makes the image itself.
  device.pushErrorScope('validation');
  let fault: GPUError | null = null;
  let image = createImage(device, width, height);
  try {
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: image }, [width, height]);
    bitmap.close();
    scope.postMessage({ id, width, height });
    // The page says no if the image is not the copy it holds doubled, and its tiles are dropped.
    const levels = Math.max(1, Math.round(Math.log2(width / held[0])));
    for (let level = 0; level < levels; level++) {
      if (level) {
        const half = halve(image, srgb);
        image.destroy();
        image = half;
      }
      for (let y = 0; y < image.height; y += tile) {
        for (let x = 0; x < image.width; x += tile) {
          signal.throwIfAborted();
          const w = Math.min(tile, image.width - x);
          const h = Math.min(tile, image.height - y);
          let piece = scratch.get(`${w}x${h}`);
          if (!piece) {
            piece = device.createTexture({
              size: [w, h],
              format: 'rgba8unorm',
              usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
            });
            scratch.set(`${w}x${h}`, piece);
          }
          const copy = device.createCommandEncoder();
          copy.copyTextureToTexture({ texture: image, origin: [x, y] }, { texture: piece }, [w, h]);
          device.queue.submit([copy.finish()]);
          const { levels: made } = await encoder.encodeMipChainFromTexture(piece, { opaque: true });
          const block = made[0]!;
          // The encoder may hand out the same memory again. This copy is the page's to keep.
          const data = (block.data as Uint8Array<ArrayBuffer>).slice();
          scope.postMessage(
            {
              id,
              tile: {
                level,
                x,
                y,
                width: w,
                height: h,
                bytesPerRow: (block.paddedWidth / 4) * encoder.bytesPerBlock,
                data,
              },
            },
            [data.buffer]
          );
          if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
        }
      }
    }
  } finally {
    image.destroy();
    fault = await device.popErrorScope();
  }
  if (fault) throw new Error(fault.message);
  scope.postMessage({ id, done: true });
}

const stops = new Map<number, AbortController>();
let last: Promise<unknown> = Promise.resolve();

async function make(request: StreamRequest) {
  const { id } = request;
  const stop = new AbortController();
  stops.set(id, stop);
  let lost = true;
  try {
    const file = await fetchFile(request, stop.signal);
    lost = false;
    const turn = last.then(() => encode(request, file, stop.signal));
    last = turn.catch(() => {});
    await turn;
  } catch (error) {
    scope.postMessage({ id, error: String(error), lost });
  } finally {
    stops.delete(id);
  }
}

scope.onmessage = ({ data }) => {
  if ('stop' in data) stops.get(data.id)?.abort();
  else void make(data);
};
