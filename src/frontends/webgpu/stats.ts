import type { World } from 'koota';
import { ResolutionGovernor, WebGPURenderer } from './traits.ts';

const EVERY = 500;

/**
 * A line of numbers over the view, for a device with no console to read them from. It is
 * only made when the address has `?stats`. Returns what to call at the end of each frame
 * with the frame's time and how long its systems took, both in milliseconds.
 */
export function createStats(world: World) {
  const line = document.createElement('output');
  line.className = 'stats';
  document.body.append(line);
  let last = -1;
  let since = 0;
  let frames = 0;
  let worst = 0;
  let spent = 0;
  let changes = 0;
  let step = -1;

  return (now: number, cpu: number) => {
    const interval = last < 0 ? 0 : now - last;
    last = now;
    frames++;
    since += interval;
    worst = Math.max(worst, interval);
    spent += cpu;
    const renderer = world.get(WebGPURenderer)!;
    if (renderer.step !== step) changes++;
    step = renderer.step;
    if (since < EVERY) return;

    const governor = world.get(ResolutionGovernor);
    const targets = renderer.targets;
    const parts = [
      `${Math.round((1000 * frames) / since)} fps`,
      `worst ${Math.round(worst)} ms`,
      `cpu ${(spent / frames).toFixed(1)} ms`,
    ];
    if (governor) {
      const { gpu, late, behind } = governor.report;
      parts.push(`gpu ${gpu ? gpu.toFixed(1) : '?'} ms`, `late ${Math.round(100 * late)}%`);
      // How long after a frame is sent the GPU is done with it. Past fifty it trails the hand.
      parts.push(`behind ${Math.round(behind)} ms`);
      parts.push(`step ${step} (${changes - 1} changes)`);
    }
    if (targets) {
      const { renderWidth, renderHeight, width, height } = targets;
      parts.push(`${renderWidth}x${renderHeight} to ${width}x${height}`);
    }
    line.textContent = `${renderer.quality.name} · ${parts.join(' · ')}`;
    since = 0;
    frames = 0;
    worst = 0;
    spent = 0;
  };
}
