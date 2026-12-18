import { ASTC4x4Encoder, EACR11Encoder } from 'gputex';
import type { StreamReply, StreamRequest } from './texture-stream.ts';

// The worker's half of texture-stream.ts. One image at a time: fetch it, decode it, hand
// it to this worker's own GPU device, and encode it tile by tile into the blocks the page's
// device samples. Nothing here touches the page's thread, and each piece of GPU work is
// short enough for a frame to be drawn between two of them.

type Scope = {
  onmessage: ((event: MessageEvent<StreamRequest>) => void) | null;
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
  };
})();

async function encode({ id, url, channels, tile, pause }: StreamRequest) {
  const { device, colour, single, scratch } = await setup;
  const encoder = channels === 1 ? single : colour;
  if (!encoder) throw new Error('No encoder for a map with one channel.');
  const response = await fetch(url);
  // A development server answers for a missing file with the page itself.
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
    throw new Error(`Could not load ${url}`);
  const bitmap = await createImageBitmap(await response.blob(), DECODE);
  const { width, height } = bitmap;
  const full = device.createTexture({
    size: [width, height],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  try {
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: full }, [width, height]);
    bitmap.close();
    scope.postMessage({ id, width, height });
    for (let y = 0; y < height; y += tile) {
      for (let x = 0; x < width; x += tile) {
        const w = Math.min(tile, width - x);
        const h = Math.min(tile, height - y);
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
        copy.copyTextureToTexture({ texture: full, origin: [x, y] }, { texture: piece }, [w, h]);
        device.queue.submit([copy.finish()]);
        const { levels } = await encoder.encodeMipChainFromTexture(piece, { opaque: true });
        const level = levels[0]!;
        // The encoder may hand out the same memory again. This copy is the page's to keep.
        const data = (level.data as Uint8Array<ArrayBuffer>).slice();
        scope.postMessage(
          {
            id,
            tile: {
              x,
              y,
              width: w,
              height: h,
              bytesPerRow: (level.paddedWidth / 4) * encoder.bytesPerBlock,
              data,
            },
          },
          [data.buffer]
        );
        if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
  } finally {
    full.destroy();
  }
  scope.postMessage({ id, done: true });
}

let last: Promise<void> = Promise.resolve();
scope.onmessage = ({ data }) => {
  last = last
    .then(() => encode(data))
    .catch((error: unknown) => scope.postMessage({ id: data.id, error: String(error) }));
};
