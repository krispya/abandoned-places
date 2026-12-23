import { R, type World } from 'koota';
import { materialId, type MaterialName } from '../../level/catalog.ts';
import { CELL, CHUNK_CELLS, Edge, type Cell } from '../../level/maze.ts';
import { Chunk, ChunkCells, IsChunkLoader, Model, type ChunkPlan } from '../../level/traits.ts';
import { Transform } from '../../spatial/traits.ts';
import { everyRung, type Rung } from '../../stream/assets.ts';
import { keeps, kept } from '../../stream/cache.ts';
import { createScheduler } from '../../stream/scheduler.ts';
import type { Material } from './materials.ts';
import type { LoadedModel, ModelLoader } from './models.ts';
import type { LoadedTexture, TextureLoader } from './textures.ts';

// Says what the place around the walker needs and lets the scheduler fetch it. How soon a
// thing is needed is how long the walk to it is: through doorways and round walls, since a
// room on the other side of a wall may be a long way off. What cannot be walked to at all,
// among the ground that is loaded, counts as further off still.

/** Metres a second, for turning a distance into how soon. */
const WALK = 1.4;
/**
 * Cells walked within which an image is wanted whole, and within which at half size. Past
 * about two cells a screen has fewer pixels across a wall than half its image has, and past
 * seven fewer than the smallest copy has.
 */
const WHOLE = 2;
const HALF = 7;
/** Cells walked beyond which nobody looks for a way. */
const REACH = 56;
/** Seconds added to what no way was found to. */
const NO_WAY = 12;
/** Seconds within which what is wanted and not here at all counts as keeping the walker waiting. */
const SOON = 5;
/** Frames between one look at what is needed and the next. */
const EVERY = 6;
/**
 * Cells the dark spreads from one that is waiting, through open edges only. A room goes dark
 * as one, and a hall only around what it is waiting for.
 */
const SPREAD = 3;
/** Failed fetches in a row after which a room stops waiting for something and lights without it. */
const GIVEN_UP = 4;

/** The share of the room for images that cutting down goes on to, once it has begun. */
const EASE = 0.85;
/** Images cut down in one look. Each is a little GPU work. */
const CUTS = 6;

/** Which of a chunk's cells have their lights off, row by row, and a number that changes when they do. */
export type Dark = { cells: Uint8Array; stamp: number };

export type Streaming = ReturnType<typeof createStreaming>;

type Catalog = {
  materials: Material[];
  models: LoadedModel[];
  /** The materials each loaded chunk is drawn with, beyond what its cells name. */
  chunks: Map<ChunkPlan, { batches: { material: number }[] }>;
};

const key = (x: number, z: number) => (x + 32768) * 65536 + (z + 32768);

export function createStreaming(
  textures: TextureLoader,
  models: ModelLoader,
  /** The most of an image this device is given: 2 for half size, 3 for the whole. */
  most: number,
  /** Bytes of images to hold on the GPU before cutting down those furthest off. */
  room: number,
  /** The folder the rungs' addresses are relative to. */
  base: string
) {
  let catalog: Catalog = { materials: [], models: [], chunks: new Map() };
  const images = new Map<string, LoadedTexture>();
  const shapes = new Map<string, LoadedModel>();
  // What an earlier visit left in the browser's keeping. See stream/cache.ts.
  const address = (rung: Rung) => new URL(base + rung.url, document.baseURI).href;
  let held = new Set<string>();
  let keeping = false;
  const ready = (async () => {
    keeping = await keeps();
    if (keeping) held = await kept(new Set(everyRung().map((url) => address({ url, bytes: 0 }))));
  })();
  const known = (rungs: Rung[]) => {
    for (const rung of rungs) rung.kept = held.has(address(rung));
  };
  const connection = (navigator as { connection?: { downlink?: number; saveData?: boolean } })
    .connection;
  const downlink = connection?.downlink;
  // Whoever has asked their browser to save data is not sent whole images.
  if (connection?.saveData) most = Math.min(most, 2);
  const scheduler = createScheduler(
    async (id, level, signal, heard) => {
      const image = images.get(id);
      const shape = shapes.get(id);
      if (image) await textures.set(image, level, signal, heard);
      else await models.set(shape!, level, signal, heard);
      // It is kept now, and having it again after letting it go takes none of the line.
      if (keeping) (image ?? shape!).rungs[level - 1]!.kept = true;
    },
    // A browser that says how fast the line is saves the first guesses from being wrong.
    { rate: downlink ? downlink * 125_000 : undefined }
  );

  // The browser knows the line is back before any fetch has shown it.
  const retry = () => scheduler.retry();
  addEventListener('online', retry);

  const cells = new Map<number, Cell>();
  const steps = new Map<number, number>();
  const queue: number[] = [];
  const nearest = new Map<ChunkPlan, number>();
  /** Cells waiting for something, and how far the dark has spread from them to each cell. */
  const waiting: number[] = [];
  const spread = new Map<number, number>();
  const dark = new Map<ChunkPlan, Dark>();
  const lit: Dark = { cells: new Uint8Array(CHUNK_CELLS * CHUNK_CELLS), stamp: 0 };
  let frame = 0;
  let behind = 0;
  /** The most of anything to send for in this look. */
  let limit = Infinity;
  /** What each image is wanted at and how soon, in this look. */
  const wanted = new Map<LoadedTexture, { level: number; seconds: number }>();
  let bytes = 0;
  /** The floor, wall and ceiling nearest the walker that have their images, and how near, in this look. */
  const lastSeen: (Material | undefined)[] = [undefined, undefined, undefined];
  const nearestOf = [Infinity, Infinity, Infinity];
  /** The floors, walls and ceilings in this look with none of their images and nothing in their place. */
  const lacking = [new Set<Material>(), new Set<Material>(), new Set<Material>()];
  /** Cutting down has begun and goes on until there is room to spare. */
  let cutting = false;

  function wantImage(image: LoadedTexture, level: number, seconds: number) {
    if (!image.id || !image.rungs.length) return;
    if (!scheduler.has(image.id)) {
      known(image.rungs);
      scheduler.add(image.id, image.rungs, image.level);
      images.set(image.id, image);
    }
    const allowed = Math.min(level, most, limit, image.rungs.length);
    const want = wanted.get(image);
    if (want) {
      want.level = Math.max(want.level, allowed);
      want.seconds = Math.min(want.seconds, seconds);
    } else wanted.set(image, { level: allowed, seconds });
    if (seconds <= SOON && image.level === 0) behind++;
  }

  /**
   * Shares the room for images out among those wanted, and has the scheduler send for them.
   * Where they would not all fit, the furthest are wanted at half size and not whole, and
   * then at their smallest. That turns only on where the walker is and not on what is held,
   * so nothing is fetched and given up by turns while they stand still.
   */
  function share() {
    let total = 0;
    for (const image of images.values())
      total += textures.bytes(image, wanted.get(image)?.level ?? Math.min(1, image.level));
    if (total > room * EASE) {
      // Of a material's images the colour is asked for first, and is the last to be cut.
      const furthest = [...wanted].reverse().sort(([, a], [, b]) => b.seconds - a.seconds);
      for (const level of [2, 1])
        for (const [image, want] of furthest) {
          if (total <= room * EASE) break;
          if (want.level <= level) continue;
          total -= textures.bytes(image, want.level) - textures.bytes(image, level);
          want.level = level;
        }
    }
    for (const [image, { level, seconds }] of wanted) scheduler.want(image.id!, level, seconds);
  }

  /**
   * Keeps the images within the room there is for them. Those furthest from the walker,
   * and those of rooms no longer loaded, are cut down to the size they are wanted at now,
   * or to their smallest. They come back from what the browser kept when they are wanted.
   */
  function trim() {
    bytes = 0;
    for (const image of images.values()) bytes += textures.bytes(image);
    if (bytes > room) cutting = true;
    else if (bytes <= room * EASE) cutting = false;
    if (!cutting) return;
    const spare: LoadedTexture[] = [];
    for (const image of images.values())
      // One with a copy on its way is left until that is here, or the two would cross.
      if (image.level > Math.max(1, wanted.get(image)?.level ?? 0) && !scheduler.loading(image.id!))
        spare.push(image);
    const soon = (image: LoadedTexture) => wanted.get(image)?.seconds ?? Infinity;
    spare.sort((a, b) => soon(b) - soon(a) || 0);
    for (const image of spare.slice(0, CUTS)) {
      const level = Math.max(1, wanted.get(image)?.level ?? 0);
      scheduler.lowered(image.id!, level);
      void textures.set(image, level).catch(() => {});
    }
  }

  function wantMaterial(material: Material | undefined, level: number, seconds: number) {
    if (material) for (const image of material.textures) wantImage(image, level, seconds);
  }

  /** Whether an image has a copy to draw with. */
  const arrived = (image: LoadedTexture) => image.level > 0 || !image.rungs.length;
  /** Or never will, for all the waiting. */
  const here = (image: LoadedTexture) => arrived(image) || scheduler.failures(image.id!) >= GIVEN_UP;

  const materialHere = (material: Material | undefined) =>
    !material || !!material.standIn || material.textures.every(here);

  /**
   * With the line down, a floor, wall or ceiling that has none of its own images is drawn
   * as the last one of its kind the walker was nearest that has them. The maze repeats
   * what it has shown already, in rooms of the shape they always had, and the rooms take
   * on their own look again when the line is back and their images arrive.
   */
  function stand(material: Material | undefined, kind: number, seconds: number) {
    if (!material) return;
    if (!material.textures.every(arrived)) {
      if (!material.standIn) lacking[kind]!.add(material);
      return;
    }
    material.standIn = undefined;
    if (seconds < nearestOf[kind]! && material.textures.some((image) => image.rungs.length)) {
      nearestOf[kind] = seconds;
      lastSeen[kind] = material;
    }
  }

  /** Gives what lacks its images a stand-in, once the look has found the nearest of each kind. */
  function standIn() {
    for (const [kind, materials] of lacking.entries()) {
      if (scheduler.down) for (const material of materials) material.standIn = lastSeen[kind];
      materials.clear();
    }
  }

  function modelHere(model: LoadedModel | undefined) {
    if (!model || !model.rungs.length) return true;
    // With the line down, a room does not stay dark for want of what stands in it.
    if (scheduler.down || scheduler.failures(model.id) >= GIVEN_UP) return true;
    if (model.level === 0) return false;
    // Its shape with none of its colour would stand in the light as a grey thing.
    return model.images.color.every((path) => here(textures.load(path, true)));
  }

  /**
   * Spreads the dark from the cells that wait, and notes which chunks it changed. Lights that
   * have come on stay on. A room may come to wait for something again, as when the line is
   * back after it was lit without, but nobody is to see its lights go off for that.
   */
  function darken(world: World) {
    spread.clear();
    queue.length = 0;
    for (const at of waiting) {
      if (spread.has(at)) continue;
      spread.set(at, 0);
      queue.push(at);
    }
    for (let next = 0; next < queue.length; next++) {
      const at = queue[next]!;
      const gone = spread.get(at)!;
      if (gone >= SPREAD) continue;
      const x = Math.floor(at / 65536) - 32768;
      const z = (at % 65536) - 32768;
      const cell = cells.get(at)!;
      const go = (nx: number, nz: number, edge: Edge | undefined) => {
        const to = key(nx, nz);
        if (edge !== Edge.open || spread.has(to) || !cells.has(to)) return;
        spread.set(to, gone + 1);
        queue.push(to);
      };
      go(x + 1, z, cell.east);
      go(x, z + 1, cell.north);
      go(x - 1, z, cells.get(key(x - 1, z))?.east);
      go(x, z - 1, cells.get(key(x, z - 1))?.north);
    }
    const seen = new Set<ChunkPlan>();
    world.query(R(Chunk, ChunkCells)).each((chunk, plan) => {
      seen.add(plan);
      let held = dark.get(plan);
      const first = !held;
      if (!held)
        dark.set(plan, (held = { cells: new Uint8Array(CHUNK_CELLS * CHUNK_CELLS), stamp: 1 }));
      let changed = false;
      for (let j = 0; j < CHUNK_CELLS; j++)
        for (let i = 0; i < CHUNK_CELLS; i++) {
          const index = j * CHUNK_CELLS + i;
          const waits = spread.has(key(chunk.x * CHUNK_CELLS + i, chunk.z * CHUNK_CELLS + j));
          const off = Number(waits && (first || held.cells[index] === 1));
          if (held.cells[index] !== off) changed = true;
          held.cells[index] = off;
        }
      if (changed) held.stamp++;
    });
    for (const plan of dark.keys()) if (!seen.has(plan)) dark.delete(plan);
  }

  function wantModel(model: LoadedModel | undefined, level: number, seconds: number) {
    if (!model) return;
    if (!scheduler.has(model.id)) {
      known(model.rungs);
      scheduler.add(model.id, model.rungs, model.level);
      shapes.set(model.id, model);
    }
    // Coarse geometry does for anything but what is close.
    scheduler.want(model.id, level === 1 || limit === 1 ? 1 : 2, seconds);
    if (seconds <= SOON && model.level === 0) behind++;
    // Its images are sent for alongside its geometry, not once that has arrived.
    const { color, normal, arm } = model.images;
    for (const path of color) wantImage(textures.load(path, true), level, seconds);
    for (const path of normal)
      wantImage(textures.load(path, false, 4, [0.5, 0.5, 1]), level, seconds);
    for (const path of arm) wantImage(textures.load(path, false), level, seconds);
  }

  /** How many cells' walk each loaded cell is from the one at (x, z). */
  function walk(x: number, z: number) {
    steps.clear();
    if (!cells.has(key(x, z))) return;
    queue.length = 0;
    queue.push(x, z);
    steps.set(key(x, z), 0);
    for (let at = 0; at < queue.length; at += 2) {
      const cx = queue[at]!;
      const cz = queue[at + 1]!;
      const taken = steps.get(key(cx, cz))!;
      if (taken >= REACH) continue;
      const cell = cells.get(key(cx, cz))!;
      const go = (nx: number, nz: number, edge: Edge | undefined) => {
        const to = key(nx, nz);
        if (edge === undefined || edge === Edge.wall || steps.has(to) || !cells.has(to)) return;
        steps.set(to, taken + 1);
        queue.push(nx, nz);
      };
      // A cell holds what stands on its east and north edges. The other two are its neighbours'.
      go(cx + 1, cz, cell.east);
      go(cx, cz + 1, cell.north);
      go(cx - 1, cz, cells.get(key(cx - 1, cz))?.east);
      go(cx, cz - 1, cells.get(key(cx, cz - 1))?.north);
    }
  }

  return {
    scheduler,
    /** Whose materials, models and chunks to look after. */
    set catalog(next: Catalog) {
      catalog = next;
    },
    /** Things wanted soon that are not here at all, as of the last look. */
    get behind() {
      return behind;
    },
    /** Done once it is known what an earlier visit left behind. Nothing is sent for before. */
    ready,
    /** Bytes of images on the GPU, roughly, as of the last look. */
    get bytes() {
      return bytes;
    },
    /** Bytes of images to hold before cutting down those furthest off. */
    get room() {
      return room;
    },
    set room(next: number) {
      room = next;
    },
    /**
     * The cells of a chunk whose lights stay off: those waiting for the first copy of what
     * they are made of or of what stands in them, and the room around them. Nobody is shown
     * a room of flat colour with nothing in it. They see a room with its lights off, and
     * the lights come on when it is ready.
     */
    dark: (plan: ChunkPlan): Dark => dark.get(plan) ?? lit,
    /**
     * Looks at what is needed, every few frames or `now`, and has the scheduler act on it.
     * `only` holds everything to its smallest copies, for before the walk has begun.
     */
    update(world: World, now = false, only = Infinity) {
      if (frame++ % EVERY && !now) return;
      limit = only;
      let px = 0;
      let pz = 0;
      world.query(R(Transform), IsChunkLoader).each((transform) => {
        px = transform.position.$0;
        pz = transform.position.$2;
      });
      cells.clear();
      world.query(R(Chunk, ChunkCells)).each((chunk, plan) => {
        for (let j = 0; j < CHUNK_CELLS; j++)
          for (let i = 0; i < CHUNK_CELLS; i++)
            cells.set(
              key(chunk.x * CHUNK_CELLS + i, chunk.z * CHUNK_CELLS + j),
              plan.cells[j * CHUNK_CELLS + i]!
            );
      });
      walk(Math.floor(px / CELL), Math.floor(pz / CELL));

      /** How soon the cell at (x, z) is reached, in seconds, and how much of an image it is owed. */
      const need = (x: number, z: number): [seconds: number, level: number] => {
        const taken = steps.get(key(x, z));
        if (taken !== undefined)
          return [(taken * CELL) / WALK, taken <= WHOLE ? 3 : taken <= HALF ? 2 : 1];
        const away = Math.hypot((x + 0.5) * CELL - px, (z + 0.5) * CELL - pz);
        return [away / WALK + NO_WAY, away <= HALF * CELL ? 2 : 1];
      };

      behind = 0;
      nearestOf.fill(Infinity);
      wanted.clear();
      waiting.length = 0;
      nearest.clear();
      const { materials } = catalog;
      const named = (name: MaterialName | null) => (name ? materials[materialId(name)] : undefined);
      world.query(R(Chunk, ChunkCells)).each((chunk, plan) => {
        let soonest = Infinity;
        for (let j = 0; j < CHUNK_CELLS; j++)
          for (let i = 0; i < CHUNK_CELLS; i++) {
            const cell = plan.cells[j * CHUNK_CELLS + i]!;
            const [seconds, level] = need(chunk.x * CHUNK_CELLS + i, chunk.z * CHUNK_CELLS + j);
            soonest = Math.min(soonest, seconds);
            const floor = named(cell.floor);
            const wall = named(cell.wall);
            const ceiling = named(cell.ceiling);
            wantMaterial(floor, level, seconds);
            wantMaterial(wall, level, seconds);
            wantMaterial(ceiling, level, seconds);
            stand(floor, 0, seconds);
            stand(wall, 1, seconds);
            stand(ceiling, 2, seconds);
            if (!materialHere(floor) || !materialHere(wall) || !materialHere(ceiling))
              waiting.push(key(chunk.x * CHUNK_CELLS + i, chunk.z * CHUNK_CELLS + j));
          }
        nearest.set(plan, soonest);
      });
      standIn();
      // Trim, frames and the like are in no cell's own list. They come with their chunk.
      for (const [plan, mesh] of catalog.chunks) {
        const seconds = nearest.get(plan);
        if (seconds === undefined) continue;
        const level = seconds <= (WHOLE * CELL) / WALK ? 3 : seconds <= (HALF * CELL) / WALK ? 2 : 1;
        for (const batch of mesh.batches) wantMaterial(materials[batch.material], level, seconds);
      }
      world.query(R(Transform, Model)).each((transform, model) => {
        const x = transform.position.$0;
        const z = transform.position.$2;
        const cx = Math.floor(x / CELL);
        const cz = Math.floor(z / CELL);
        const [seconds, level] = need(cx, cz);
        const shape = catalog.models[model.id];
        wantModel(shape, level, seconds);
        if (!modelHere(shape) && cells.has(key(cx, cz))) waiting.push(key(cx, cz));
      });
      darken(world);
      share();
      trim();
      scheduler.tick();
    },
    destroy() {
      scheduler.stop();
      removeEventListener('online', retry);
    },
  };
}
