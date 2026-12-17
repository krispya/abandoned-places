/**
 * How much of the picture a device is asked to draw. The tier is chosen once, when the page
 * loads, and decides everything that is built into a pipeline or an asset. Within a tier
 * that upscales, the resolution governor moves along `ratios` while the game runs.
 */
export type Quality = {
  name: 'full' | 'mobile';
  /** The drawing buffer never exceeds this pixel ratio or these long and short sides. */
  maxPixelRatio: number;
  maxBuffer: readonly [number, number];
  /**
   * How a frame drawn below the display size is brought up to it. Spatial sharpens the edges
   * of each multisampled frame on its own. Temporal drops multisampling and rebuilds detail
   * from the frames before, at a cost for every pixel of the display.
   */
  upscaling: 'spatial' | 'temporal';
  /**
   * Display size over render size for each step of the governor, finest first. Empty draws
   * every display pixel and skips the upscaler.
   */
  ratios: readonly number[];
  /** The step to begin on. */
  ratio: number;
  /** Depth lookups that find what stands between a surface and a light: 6, 8 or 12. */
  blockerTaps: number;
  /** Pairs of comparisons in each soft shadow, a divisor of 16. */
  filterTaps: number;
  /** Depth pairs read around each pixel for contact shading, up to 9. */
  contactTaps: number;
  /** Slices of air between the eye and the end of the fog. */
  fogSlices: number;
  /** Loaded images are stored at this fraction of their size. */
  textureScale: number;
  /** Images decoded at once. A phone runs out of memory long before a laptop does. */
  textureDecodes: number;
  anisotropy: number;
};

export const FULL: Quality = {
  name: 'full',
  maxPixelRatio: Infinity,
  maxBuffer: [2560, 1440],
  upscaling: 'spatial',
  ratios: [],
  ratio: 0,
  blockerTaps: 12,
  filterTaps: 16,
  contactTaps: 9,
  fogSlices: 48,
  textureScale: 1,
  textureDecodes: Infinity,
  anisotropy: 8,
};

// Sized for the GPU of an iPhone 16, which draws around a fifth of what a laptop does.
// At these sizes the spatial path gives a sharper picture than the temporal one for the
// same GPU time, because the temporal passes alone cost a third of the frame.
export const MOBILE: Quality = {
  name: 'mobile',
  maxPixelRatio: 2,
  maxBuffer: [1920, 1080],
  upscaling: 'spatial',
  ratios: [1.3, 1.5, 1.75, 2.1],
  ratio: 1,
  blockerTaps: 8,
  filterTaps: 8,
  contactTaps: 6,
  fogSlices: 32,
  textureScale: 0.5,
  textureDecodes: 4,
  anisotropy: 4,
};

const TIERS: Record<string, Quality> = { full: FULL, mobile: MOBILE };

/**
 * A device held in the hand starts on the mobile tier and anything with a mouse gets the
 * full picture. The address can override the guess with `?quality=full` or `?quality=mobile`,
 * and compare the two ways of upscaling with `?upscaling=spatial` or `?upscaling=temporal`.
 */
export function pickQuality(): Quality {
  const query = new URLSearchParams(location.search);
  const handheld = matchMedia('(pointer: coarse) and (hover: none)').matches;
  const tier = TIERS[query.get('quality') ?? ''] ?? (handheld ? MOBILE : FULL);
  const upscaling = query.get('upscaling');
  if (upscaling !== 'spatial' && upscaling !== 'temporal') return tier;
  return { ...tier, upscaling };
}

/** The largest pixel ratio that keeps the drawing buffer within the tier's limits. */
export function getPixelRatio(quality: Quality, width: number, height: number, device: number) {
  const [long, short] = quality.maxBuffer;
  return Math.min(
    device,
    quality.maxPixelRatio,
    long / Math.max(width, height),
    short / Math.min(width, height)
  );
}

/** The size the scene is drawn at before it is upscaled to the display. */
export function getRenderSize(width: number, height: number, ratio: number): [number, number] {
  return [Math.max(1, Math.floor(width / ratio)), Math.max(1, Math.floor(height / ratio))];
}
