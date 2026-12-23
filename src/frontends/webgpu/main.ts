import type { World } from 'koota';
import wasm from 'tumble.js/tumble.wasm?url';
import { Dream } from '../../dream/traits.ts';
import { levelActions } from '../../level/actions.ts';
import { attemptRow, CELL, LAST } from '../../level/config.ts';
import { playerActions } from '../../player/actions.ts';
import { Idle } from '../../actor/traits.ts';
import { materialList, modelList } from '../../level/catalog.ts';
import { createPhysics } from '../../physics/context.ts';
import { createWorld, startInBedroom, startInShaft, startInWing } from '../../world.ts';
import { createAudioRig } from '../audio/rig.ts';
import { Audio } from '../audio/traits.ts';
import { attachControls } from '../controls.ts';
import { showLoading } from '../loading.ts';
import { createPacer } from '../pace.ts';
import '../styles.css';
import { createGovernor } from './governor.ts';
import { keepPlaying } from './hot.ts';
import { getStepCost } from './quality.ts';
import { createRenderer, loadCatalog } from './renderer.ts';
import { renderFrame } from './schedule.ts';
import { createStats } from './stats.ts';
import { FramePacer, ResolutionGovernor, WebGPURenderer } from './traits.ts';

const app = document.getElementById('app')!;

async function start() {
  const canvas = document.createElement('canvas');
  app.replaceChildren(canvas);
  // The renderer, the physics, and then what the room the walk starts in is drawn with.
  const loading = showLoading(app, 3);
  const { track } = loading;
  const [renderer, physics] = await Promise.all([
    track(createRenderer(canvas)),
    track(createPhysics(wasm)),
  ]);
  loadCatalog(renderer, materialList, modelList);

  // A shared seed lets two walks start on the same floor plan.
  const params = new URLSearchParams(location.search);
  const seed = params.get('seed');
  const world = createWorld(
    physics,
    seed && /^\d+$/.test(seed) && Number(seed) <= 0xffffffff ? Number(seed) : undefined
  );
  const memory = Number(params.get('memory'));
  const wing = params.get('wing');
  if (params.has('bedroom')) {
    startInBedroom(world);
    world.set(Dream, { wake: 1 });
  } else if (wing === 'waiting' || wing === 'dome') {
    startInWing(world, wing);
    world.set(Dream, { wake: 1 });
  } else if (Number.isInteger(memory) && memory > 0 && memory <= LAST + 1) {
    const z = attemptRow(memory - 1) * CELL - 1.2;
    levelActions(world).loadAround(CELL / 2, z, 1);
    playerActions(world).teleport([CELL / 2, 0, z], Math.PI);
  } else startInShaft(world);
  await track(firstSight(renderer, world));
  loading.remove();
  world.get(Idle)!.lastInput = performance.now();
  world.add(WebGPURenderer(renderer), FramePacer(createPacer()));
  const { steps, step } = renderer.quality;
  if (steps.length > 1)
    world.add(ResolutionGovernor(createGovernor(steps.map(getStepCost), step, 120)));
  // Leave the audio buffers and room responses unbuilt until the first gesture.
  const engage = () => {
    if (!world.has(Audio)) world.add(Audio(createAudioRig()));
    void world.get(Audio)!.context.resume();
  };
  const game = {
    world,
    renderer,
    engage,
    /** Set when a frame throws during development, until the next save. */
    halted: false,
    detachControls: attachControls(world, canvas, engage),
  };

  // Frame times on screen, for a phone. Nothing is drawn over the view without asking.
  const stats = new URLSearchParams(location.search).has('stats') ? createStats(world) : undefined;

  function frame(now: number) {
    const began = performance.now();
    try {
      if (!game.halted) renderFrame(world, now);
    } catch (error) {
      if (!import.meta.hot) throw error;
      // A broken system should report once and resume on the next save.
      console.error(error);
      game.halted = true;
    }
    stats?.(now, performance.now() - began);
    frameId = requestAnimationFrame(frame);
  }
  let frameId = requestAnimationFrame(frame);

  void renderer.gpu.device.lost.then(() => {
    cancelAnimationFrame(frameId);
    game.detachControls();
    void world.get(Audio)?.context.close();
    renderer.television.destroy();
    world.destroy();
    showError(new Error('The graphics device was lost. Reload to try again.'));
  });
  return game;
}

/** The longest the walk waits to begin, in milliseconds. After that it begins with what has come. */
const LONGEST_WAIT = 12000;

/**
 * Waits for the smallest copies of what is seen from where the walk starts, and nothing more.
 * The rest arrives as the walk goes on. See streaming.ts.
 */
async function firstSight(renderer: Awaited<ReturnType<typeof createRenderer>>, world: World) {
  await renderer.streaming.ready;
  const began = performance.now();
  do {
    renderer.streaming.update(world, true, 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
  } while (renderer.streaming.behind > 0 && performance.now() - began < LONGEST_WAIT);
}

export type Game = Awaited<ReturnType<typeof start>>;

// With nothing to draw with, say why in place of the view
function showError(error: Error) {
  console.error(error);
  const message = document.createElement('p');
  message.textContent = error.message;
  app.replaceChildren(message);
}

if (import.meta.hot) {
  import.meta.hot.accept();
  void keepPlaying(import.meta.hot, start).catch(showError);
} else {
  void start().catch(showError);
}
