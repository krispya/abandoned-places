import type { Heard } from '../../stream/cache.ts';

/**
 * Bigger copies of images for a phone, made off the page's thread. Decoding one and handing
 * it to the GPU holds a thread for 12 to 40 ms on an iPhone, and encoding it whole holds the
 * GPU for longer than a frame. So a worker with a GPU device of its own fetches the image,
 * encodes it a tile at a time and sends back only the finished blocks, which the page
 * writes into a texture in well under a millisecond each. See texture-worker.ts.
 */

/** Pixels along the side of a tile. One is a few milliseconds of GPU time on an iPhone. */
const TILE = 512;
/** Milliseconds the worker leaves between tiles, for the frame being drawn meanwhile. */
const PAUSE = 4;

export type StreamRequest = {
  id: number;
  url: string;
  channels: 1 | 4;
  /** Whether its bytes are sRGB, to be averaged as light where it is made smaller. */
  srgb: boolean;
  /** The size of the copy the page holds. The worker makes every level bigger than that. */
  held: [number, number];
  tile: number;
  pause: number;
};

/** Says that an image is no longer wanted. */
export type StreamStop = { id: number; stop: true };

export type StreamTile = {
  /** 0 for the image at its own size, 1 for half of that and so on. */
  level: number;
  x: number;
  y: number;
  width: number;
  height: number;
  bytesPerRow: number;
  data: Uint8Array<ArrayBuffer>;
};

export type StreamReply = { id: number } & (
  | { heard: number; last?: boolean }
  | { width: number; height: number }
  | { tile: StreamTile }
  | { done: true }
  /** `lost` where the file never came, so that fetching it elsewhere would do no better. */
  | { error: string; lost: boolean }
);

/** The file itself could not be had. */
export class LostError extends Error {}

export type StreamHandlers = {
  /** The image's size, before any of its tiles. Throw to turn the image down. */
  size: (width: number, height: number) => void;
  tile: (tile: StreamTile) => void;
  heard?: Heard;
};

export type TextureStream = ReturnType<typeof createTextureStream>;

export function createTextureStream() {
  const worker = new Worker(new URL('./texture-worker.ts', import.meta.url), { type: 'module' });
  const jobs = new Map<
    number,
    { handlers: StreamHandlers; resolve: () => void; reject: (error: Error) => void }
  >();
  let next = 0;
  let broken: Error | undefined;

  const settle = (id: number, error?: Error) => {
    const job = jobs.get(id);
    if (!job) return;
    jobs.delete(id);
    if (error) job.reject(error);
    else job.resolve();
  };

  worker.onmessage = ({ data }: MessageEvent<StreamReply>) => {
    const job = jobs.get(data.id);
    // What the worker had sent of an image the page has turned down is dropped here.
    if (!job) return;
    try {
      if ('error' in data)
        settle(data.id, data.lost ? new LostError(data.error) : new Error(data.error));
      else if ('heard' in data) job.handlers.heard?.(data.heard, data.last);
      else if ('done' in data) settle(data.id);
      else if ('tile' in data) job.handlers.tile(data.tile);
      else job.handlers.size(data.width, data.height);
    } catch (error) {
      settle(data.id, error instanceof Error ? error : new Error(String(error)));
      worker.postMessage({ id: data.id, stop: true } satisfies StreamStop);
    }
  };
  worker.onerror = (event) => {
    broken = new Error(`The texture worker stopped: ${event.message}`);
    for (const id of jobs.keys()) settle(id, broken);
  };

  return {
    /** Fetches and encodes the image at `url`, calling back with its size and then each tile. */
    encode(
      url: string,
      channels: 1 | 4,
      srgb: boolean,
      held: [number, number],
      handlers: StreamHandlers,
      signal?: AbortSignal
    ) {
      if (broken) return Promise.reject(broken);
      if (signal?.aborted) return Promise.reject(new Error('Stopped.'));
      return new Promise<void>((resolve, reject) => {
        const id = next++;
        jobs.set(id, { handlers, resolve, reject });
        // The worker's own address is not the page's.
        const request: StreamRequest = {
          id,
          url: new URL(url, document.baseURI).href,
          channels,
          srgb,
          held,
          tile: TILE,
          pause: PAUSE,
        };
        worker.postMessage(request);
        signal?.addEventListener(
          'abort',
          () => {
            if (!jobs.has(id)) return;
            settle(id, new Error('Stopped.'));
            worker.postMessage({ id, stop: true } satisfies StreamStop);
          },
          { once: true }
        );
      });
    },
    destroy: () => worker.terminate(),
  };
}
