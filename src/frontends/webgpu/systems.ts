import type { World } from 'koota';
import { Viewport } from '../../camera/traits.ts';
import { getMaxPixelRatio } from '../viewport.ts';
import { drawFrame } from './renderer.ts';
import { WebGPURenderer } from './traits.ts';

/** Keeps the drawing buffer at the size of the canvas on screen, and tells the camera. */
export function resizeViewport(world: World) {
  const { canvas } = world.get(WebGPURenderer)!.gpu;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;

  const ratio = Math.min(window.devicePixelRatio, getMaxPixelRatio(width, height));
  const bufferWidth = Math.max(1, Math.round(width * ratio));
  const bufferHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
    canvas.width = bufferWidth;
    canvas.height = bufferHeight;
  }

  const viewport = world.get(Viewport)!;
  if (viewport.width !== width || viewport.height !== height) world.set(Viewport, { width, height });
}

export function renderWorld(world: World) {
  drawFrame(world.get(WebGPURenderer)!, world);
}
