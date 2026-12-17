import type { World } from 'koota';
import { Viewport } from '../../camera/traits.ts';
import { getPixelRatio } from './quality.ts';
import { drawFrame } from './renderer.ts';
import { ResolutionGovernor, WebGPURenderer } from './traits.ts';

/** Keeps the drawing buffer at the size of the canvas on screen, and tells the camera. */
export function resizeViewport(world: World) {
  const { gpu, quality } = world.get(WebGPURenderer)!;
  const { canvas } = gpu;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;

  const ratio = getPixelRatio(quality, width, height, window.devicePixelRatio);
  const bufferWidth = Math.max(1, Math.round(width * ratio));
  const bufferHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
    canvas.width = bufferWidth;
    canvas.height = bufferHeight;
  }

  const viewport = world.get(Viewport)!;
  if (viewport.width !== width || viewport.height !== height) world.set(Viewport, { width, height });
}

/** Draws fewer pixels when frames run late, on a tier that upscales. Takes the frame's time. */
export function governResolution(world: World, now: number) {
  const governor = world.get(ResolutionGovernor);
  if (governor) world.get(WebGPURenderer)!.step = governor.frame(now);
}

export function renderWorld(world: World) {
  drawFrame(world.get(WebGPURenderer)!, world);
}
