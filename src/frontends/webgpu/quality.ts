import type { CacheQuality } from './surface-cache.ts';
/**
 * How much of the picture a device is asked to draw. The tier is chosen once, when the page
 * loads, and decides everything that is built into a pipeline or an asset. Within a tier
 * that upscales, the resolution governor moves along `ratios` while the game runs.
 */
export type Step = {
  /** The drawing buffer stops at this pixel ratio. */
  pixelRatio: number;
  /** Display size over the size the scene is drawn at. */
  ratio: number;
};

export type Quality = {
  name: 'full' | 'mobile';
  /** The drawing buffer never exceeds this pixel ratio or these long and short sides. */
  maxPixelRatio: number;
  maxBuffer: readonly [number, number];
  /**
   * How a frame drawn below the display size is brought up to it. Temporal rebuilds detail
   * and smooth edges from the frames before. Spatial sharpens each frame on its own, so
   * its edges are only as smooth as the scene pass made them.
   */
  upscaling: 'spatial' | 'temporal';
  /**
   * How the upscaler writes its display-size passes: drawn as fullscreen triangles, or
   * stored from compute passes. They give the same image. An iPhone's GPU works in tiles
   * and draws them faster: measured on one, the two passes took 2.2 ms drawn and 2.8 ms
   * stored.
   */
  displayPasses: 'render' | 'compute';
  /**
   * Samples in each pixel of the scene pass. Four of them, with the two floating-point
   * targets the scene draws to, are more than a phone's GPU can hold in a tile: measured
   * on an iPhone, the pass took ten times as long with four samples as with one.
   */
  samples: 1 | 4;
  /**
   * The sizes the resolution governor moves between, finest first. Empty draws every
   * display pixel and skips the upscaler.
   */
  steps: readonly Step[];
  /** The step to begin on. */
  step: number;
  /** Shutter fraction at 60 Hz. Zero leaves out motion blur and the two passes that prepare it. */
  motionBlur: number;
  /** Depth lookups that find what stands between a surface and a light, 5 to 36. */
  blockerTaps: number;
  /** Comparisons in each soft shadow, up to 32. Fewer show as grain where a shadow is wide. */
  filterTaps: number;
  /** Depth pairs read around each pixel for contact shading, up to 9. */
  contactTaps: number;
  /** Texels along each side of the cube a floor lamp's shadows are kept on. */
  lampShadows: number;
  /**
   * Frames between two drawings of the shadows of furniture that moves. They are drawn afresh for
   * every panel around, and a heap of falling carts costs a phone more there than in the picture.
   */
  shadowPace: number;
  /** Slices of air between the eye and the end of the fog. */
  fogSlices: number;
  /**
   * Whether an image close by is sent for whole, where half size is the most otherwise. With
   * 'nearby', where the textures are kept in blocks, a worker makes the bigger copies. See
   * texture-stream.ts.
   */
  sharpTextures: 'all' | 'nearby' | false;
  /** Images decoded at once. A phone runs out of memory long before a laptop does. */
  textureDecodes: number;
  /**
   * Megabytes of images held on the GPU. Where those wanted would take more, the furthest
   * from the walker are drawn from smaller copies.
   */
  textureMemory: number;
  /**
   * Re-encodes each image on the GPU into the blocks a phone's hardware samples, where it
   * can, at a quarter of the memory. See compression.ts.
   */
  compressTextures: boolean;
  anisotropy: number;
  /** Solves bounced light on the surfaces of the rooms. Without it, probes trace one bounce. */
  surfaceCache?: CacheQuality;
};

export const FULL: Quality = {
  name: 'full',
  maxPixelRatio: Infinity,
  maxBuffer: [2560, 1440],
  upscaling: 'spatial',
  displayPasses: 'render',
  samples: 4,
  motionBlur: 0.5,
  steps: [],
  step: 0,
  blockerTaps: 12,
  filterTaps: 24,
  contactTaps: 9,
  lampShadows: 1024,
  shadowPace: 1,
  fogSlices: 48,
  sharpTextures: 'all',
  textureDecodes: Infinity,
  textureMemory: 512,
  compressTextures: false,
  anisotropy: 8,
};

// Sized on an iPhone: its GPU shades a pixel of this scene ten to fifteen times slower
// than a laptop's, and slower again once it is warm. The scene is drawn without
// multisampling and the upscaler's temporal path smooths its edges instead. It starts
// with the scene at the size of the page's own pixels, which a cool phone holds at sixty
// frames a second, and the governor moves from there. The last steps shrink the display
// buffer too, because the upscaler works on every pixel of it.
export const MOBILE: Quality = {
  name: 'mobile',
  maxPixelRatio: 2,
  maxBuffer: [1920, 1080],
  upscaling: 'temporal',
  displayPasses: 'render',
  samples: 1,
  motionBlur: 0,
  steps: [
    { pixelRatio: 2, ratio: 1.3 },
    { pixelRatio: 2, ratio: 1.5 },
    { pixelRatio: 2, ratio: 1.75 },
    { pixelRatio: 2, ratio: 2 },
    { pixelRatio: 1.5, ratio: 1.75 },
    { pixelRatio: 1.5, ratio: 2.1 },
  ],
  step: 3,
  blockerTaps: 8,
  filterTaps: 16,
  contactTaps: 6,
  lampShadows: 512,
  shadowPace: 2,
  fogSlices: 32,
  sharpTextures: 'nearby',
  textureDecodes: 4,
  textureMemory: 96,
  compressTextures: true,
  anisotropy: 4,
};

const TIERS: Record<string, Quality> = { full: FULL, mobile: MOBILE };

/**
 * A device held in the hand starts on the mobile tier and anything with a mouse gets the
 * full picture. The address can override the guess with `?quality=full` or `?quality=mobile`,
 * compare the two ways of upscaling with `?upscaling=spatial` or `?upscaling=temporal`,
 * and time the upscaler's compute form with `?passes=compute`.
 */
export function pickQuality(): Quality {
  const query = new URLSearchParams(location.search);
  const handheld = matchMedia('(pointer: coarse) and (hover: none)').matches;
  const tier = TIERS[query.get('quality') ?? ''] ?? (handheld ? MOBILE : FULL);
  const upscaling = query.get('upscaling');
  const passes = query.get('passes');
  return {
    ...tier,
    surfaceCache:
      query.get('gi') === 'probes'
        ? undefined
        : { stride: tier === MOBILE ? 8 : 4, rays: 4, probeRays: 8 },
    upscaling: upscaling === 'spatial' || upscaling === 'temporal' ? upscaling : tier.upscaling,
    displayPasses: passes === 'render' || passes === 'compute' ? passes : tier.displayPasses,
  };
}

/** The largest pixel ratio that keeps the drawing buffer within the limits of the tier and its step. */
export function getPixelRatio(
  quality: Quality,
  width: number,
  height: number,
  device: number,
  step = quality.step
) {
  const [long, short] = quality.maxBuffer;
  return Math.min(
    device,
    quality.maxPixelRatio,
    quality.steps[step]?.pixelRatio ?? Infinity,
    long / Math.max(width, height),
    short / Math.min(width, height)
  );
}

/**
 * The GPU work of a step relative to the others. Most of a frame is the scene, which grows
 * with the pixels it is drawn at. The rest grows with the pixels of the display buffer.
 */
export function getStepCost({ pixelRatio, ratio }: Step) {
  return (pixelRatio * pixelRatio) / (ratio * ratio) + 0.13 * pixelRatio * pixelRatio;
}

/** The size the scene is drawn at before it is upscaled to the display. */
export function getRenderSize(width: number, height: number, ratio: number): [number, number] {
  return [Math.max(1, Math.floor(width / ratio)), Math.max(1, Math.floor(height / ratio))];
}
