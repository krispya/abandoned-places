import { required, trait } from 'koota';
import type { createGovernor } from './governor.ts';
import type { RendererContext } from './renderer.ts';

/** The renderer and everything it holds on the GPU. A world trait. */
export const WebGPURenderer = trait(required<RendererContext>());

/** Picks the upscaling ratio from how the frames are arriving. A world trait, on tiers that upscale. */
export const ResolutionGovernor = trait(required<ReturnType<typeof createGovernor>>());
