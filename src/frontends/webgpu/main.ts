import wasm from 'tumble.js/tumble.wasm?url';
import { materialList, modelList } from '../../level/catalog.ts';
import { createPhysics } from '../../physics/context.ts';
import { createWorld } from '../../world.ts';
import { Audio } from '../audio/traits.ts';
import { attachControls } from '../controls.ts';
import '../styles.css';
import { createRenderer, loadCatalog } from './renderer.ts';
import { schedule } from './schedule.ts';
import { WebGPURenderer } from './traits.ts';

const app = document.getElementById('app')!;
const canvas = document.createElement('canvas');
app.append(canvas);

async function main() {
  const [renderer, physics] = await Promise.all([createRenderer(canvas), createPhysics(wasm)]);
  await loadCatalog(renderer, materialList, modelList);

  // A shared seed lets two walks start on the same floor plan.
  const seed = new URLSearchParams(location.search).get('seed');
  const world = createWorld(
    physics,
    seed && /^\d+$/.test(seed) && Number(seed) <= 0xffffffff ? Number(seed) : undefined
  );
  world.add(WebGPURenderer(renderer), Audio);
  // A browser only lets sound start from a gesture, and the click that takes the pointer is one
  const detachControls = attachControls(world, canvas, () => void world.get(Audio)!.context.resume());

  function frame(now: number) {
    for (const system of schedule) system(world, now);
    frameId = requestAnimationFrame(frame);
  }
  let frameId = requestAnimationFrame(frame);

  if (import.meta.env.DEV)
    void import('./debug.ts').then(({ exposeDebug }) => exposeDebug(world, renderer));

  await renderer.gpu.device.lost;
  cancelAnimationFrame(frameId);
  detachControls();
  void world.get(Audio)!.context.close();
  world.destroy();
  throw new Error('The graphics device was lost. Reload to try again.');
}

// With nothing to draw with, say why in place of the view
main().catch((error: Error) => {
  console.error(error);
  const message = document.createElement('p');
  message.textContent = error.message;
  app.replaceChildren(message);
});
