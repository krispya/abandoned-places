import { required, trait } from 'koota';
import type { RendererContext } from './renderer.ts';

/** The renderer and everything it holds on the GPU. A world trait. */
export const WebGPURenderer = trait(required<RendererContext>());
