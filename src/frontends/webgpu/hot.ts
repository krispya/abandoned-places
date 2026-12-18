import { View } from '../../camera/traits.ts';
import { Dream } from '../../dream/traits.ts';
import { MoveInput } from '../../input/traits.ts';
import { levelActions } from '../../level/actions.ts';
import { materialList, modelList } from '../../level/catalog.ts';
import { FloorPlan } from '../../level/traits.ts';
import { Physics } from '../../physics/traits.ts';
import { IsPlayer } from '../../player/traits.ts';
import { Transform } from '../../spatial/traits.ts';
import { Time } from '../../time/traits.ts';
import { Audio } from '../audio/traits.ts';
import { attachControls } from '../controls.ts';
import { exposeDebug } from './debug.ts';
import { loadGltf } from './gltf.ts';
import { leafHinges } from './leaf-hinges.ts';
import type { Game } from './main.ts';
import { createMaterialFactory } from './materials.ts';
import { createModelMesh } from './model-mesh.ts';
import {
  bindCatalog,
  createRenderer,
  createTargets,
  loadCatalog,
  type RendererContext,
} from './renderer.ts';
import { schedule } from './schedule.ts';
import { createTextureLoader } from './textures.ts';
import { WebGPURenderer } from './traits.ts';

type ViteHotContext = NonNullable<ImportMeta['hot']>;

// Vite re-evaluates the importers of an edit. Compare the actual exports so a
// change to movement or audio doesn't rebuild a single mesh or GPU pipeline.
const code = {
  traits: [
    View,
    Dream,
    MoveInput,
    FloorPlan,
    Physics,
    IsPlayer,
    Transform,
    Time,
    Audio,
    WebGPURenderer,
  ],
  assets: [
    materialList,
    modelList,
    loadGltf,
    leafHinges,
    createModelMesh,
    createMaterialFactory,
    createTextureLoader,
  ],
  createRenderer,
  levelActions,
  attachControls,
};

type Live = {
  game: Game;
  code: typeof code;
  defaults: RendererContext['settings'];
};

function release(renderer: RendererContext, keepModels: boolean) {
  renderer.targets?.destroy();
  renderer.contacts?.destroy();
  renderer.propShadows.destroy();
  renderer.lighting.destroy();
  renderer.television.destroy();
  renderer.upscaler?.dispose();
  const { frame, cells, instances, post } = renderer.buffers;
  for (const buffer of [frame, cells, instances, ...post]) buffer.destroy();
  for (const mesh of renderer.chunks.values()) {
    mesh.vertexBuffer.destroy();
    mesh.indexBuffer.destroy();
  }
  if (!keepModels) {
    for (const model of renderer.models) {
      for (const part of model.parts) {
        part.vertexBuffer.destroy();
        part.indexBuffer.destroy();
      }
    }
  }
}

async function replaceRenderer(live: Live) {
  const current = live.game.renderer;
  const { canvas, device } = current.gpu;
  const reuse = code.assets.every((source, i) => source === live.code.assets[i]);
  // Pipeline creation reports WGSL errors asynchronously. Keep drawing with
  // the old bindings until the complete replacement has passed validation.
  device.pushErrorScope('validation');
  let next: RendererContext | undefined;
  try {
    next = await createRenderer(canvas, current.gpu, current.quality);
    next.step = current.step;
    if (reuse) bindCatalog(next, current.materials, current.models);
    else await loadCatalog(next, materialList, modelList);
    // Validate the auto-generated bind group layouts for post effects too.
    if (current.targets)
      next.targets = createTargets(next, current.targets.width, current.targets.height);
  } catch (error) {
    await device.popErrorScope();
    if (next) release(next, reuse);
    throw error;
  }
  const error = await device.popErrorScope();
  if (error) {
    release(next, reuse);
    throw new Error(error.message);
  }

  const defaults = { ...next.settings };
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    if (current.settings[key] !== live.defaults[key]) next.settings[key] = current.settings[key];
  }
  live.defaults = defaults;
  release(current, reuse);
  Object.assign(current, next);
}

async function update(live: Live, hot: ViteHotContext) {
  const { game, code: previous } = live;
  // Trait factories are the keys into Koota's stores. A new schema cannot
  // query records belonging to the old one.
  if (code.traits.some((trait, i) => trait !== previous.traits[i])) {
    hot.invalidate('The world trait definitions changed.');
    return live;
  }
  try {
    if (createRenderer !== previous.createRenderer) await replaceRenderer(live);
    if (levelActions !== previous.levelActions) levelActions(game.world).rebuildRooms();
    if (attachControls !== previous.attachControls) {
      game.detachControls(true);
      game.detachControls = attachControls(game.world, game.renderer.gpu.canvas, game.engage);
    }
    game.schedule = schedule;
    exposeDebug(game.world, game.renderer);
    live.code = code;
  } catch (error) {
    console.error('Could not apply game update. Fix the edit and save again.', error);
  }
  return live;
}

/** Serialize saves, including ones that arrive while the first catalog loads. */
export async function keepPlaying(hot: ViteHotContext, start: () => Promise<Game>) {
  const data = hot.data as { running?: Promise<Live> };
  const running = data.running
    ? data.running.then((live) => update(live, hot))
    : start().then((game) => {
        exposeDebug(game.world, game.renderer);
        return { game, code, defaults: { ...game.renderer.settings } };
      });
  data.running = running;
  try {
    await running;
  } catch (error) {
    if (data.running === running) delete data.running;
    throw error;
  }
}
