import { levelActions } from '../../level/actions.ts';
import { materialList, modelList } from '../../level/catalog.ts';
import { attachControls } from '../controls.ts';
import { exposeDebug } from './debug.ts';
import { leafHinges } from './leaf-hinges.ts';
import type { Game } from './main.ts';
import { createMaterialFactory } from './materials.ts';
import { createModelLoader } from './models.ts';
import {
  attachLoaders,
  bindCatalog,
  createRenderer,
  createTargets,
  loadCatalog,
  type RendererContext,
} from './renderer.ts';
import { createTextureLoader } from './textures.ts';

type ViteHotContext = NonNullable<ImportMeta['hot']>;

// Koota's Vite plugin swaps systems, actions and traits in place. The rest reaches the entry
// module, where Vite re-evaluates the importers of an edit. Compare the actual exports so a
// change to the controls doesn't rebuild a single mesh or GPU pipeline.
const code = {
  assets: [
    materialList,
    modelList,
    leafHinges,
    createModelLoader,
    createMaterialFactory,
    createTextureLoader,
  ],
  createRenderer,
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
  renderer.figure.destroy();
  renderer.dome.destroy();
  renderer.propShadows.destroy();
  renderer.lampShadows.destroy();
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
    renderer.streaming.destroy();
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
    if (reuse) {
      // What is kept goes on being fetched and replaced by the loaders that made it.
      next.streaming.destroy();
      const { textures, createMaterial, modelLoader, streaming } = current;
      Object.assign(next, { textures, createMaterial, modelLoader, streaming });
      bindCatalog(next, current.materials, current.models);
    } else loadCatalog(next, materialList, modelList);
    // Validate the auto-generated bind group layouts for post effects too.
    if (current.targets)
      next.targets = createTargets(next, current.targets.width, current.targets.height);
  } catch (error) {
    await device.popErrorScope();
    if (next) release(next, reuse);
    // The loaders may already have been handed to the renderer that failed.
    attachLoaders(current);
    throw error;
  }
  const error = await device.popErrorScope();
  if (error) {
    release(next, reuse);
    attachLoaders(current);
    throw new Error(error.message);
  }

  const defaults = { ...next.settings };
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    if (current.settings[key] !== live.defaults[key]) next.settings[key] = current.settings[key];
  }
  live.defaults = defaults;
  release(current, reuse);
  Object.assign(current, next);
  attachLoaders(current);
}

async function update(live: Live) {
  const { game, code: previous } = live;
  try {
    if (createRenderer !== previous.createRenderer) await replaceRenderer(live);
    if (attachControls !== previous.attachControls) {
      game.detachControls(true);
      game.detachControls = attachControls(game.world, game.renderer.gpu.canvas, game.engage);
    }
    exposeDebug(game.world, game.renderer);
    live.code = code;
    game.halted = false;
  } catch (error) {
    console.error('Could not apply game update. Fix the edit and save again.', error);
  }
  return live;
}

/** Serialize saves, including ones that arrive while the first catalog loads. */
export async function keepPlaying(hot: ViteHotContext, start: () => Promise<Game>) {
  const data = hot.data as { running?: Promise<Live> };
  const running = data.running
    ? data.running.then(update)
    : start().then((game) => {
        exposeDebug(game.world, game.renderer);
        return { game, code, defaults: { ...game.renderer.settings } };
      });
  data.running = running;
  // A save the plugin applies never evaluates this module again. Let a halted loop try the new
  // code, and lay the loaded rooms out again when the code that builds them was the edit.
  const refresh = ({ detail }: WindowEventMap['koota:afterUpdate']) => {
    void running.then(({ game }) => {
      game.halted = false;
      if (detail.definitions.includes(levelActions)) levelActions(game.world).rebuildRooms();
    });
  };
  window.addEventListener('koota:afterUpdate', refresh);
  hot.dispose(() => window.removeEventListener('koota:afterUpdate', refresh));
  try {
    await running;
  } catch (error) {
    if (data.running === running) delete data.running;
    throw error;
  }
}
