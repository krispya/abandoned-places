import {
  CELL,
  CHUNK_CELLS,
  Edge,
  PANEL_HALF_SIZE,
  isFailing,
  lightColor,
  type Cell,
} from './maze.ts';

/** How far bounce light is followed from a light, in cells, and what survives each cell. */
export const BOUNCE_REACH = 6;
const BOUNCE_KEEP = 0.56;

// A flood runs at most BOUNCE_REACH cells from its light, and a light that far from a chunk can
// still reach it. One more cell to the west and south holds the edges on those sides.
const FLOOD_SPAN = 2 * BOUNCE_REACH + 1;
const HALO = 2 * BOUNCE_REACH + 1;
const WINDOW = CHUNK_CELLS + 2 * HALO;
/** What survives each number of steps. A doorway counts for three, so a flood can end on eight. */
const KEPT = Array.from({ length: BOUNCE_REACH + 3 }, (_, steps) => BOUNCE_KEEP ** steps);
const _reached = new Uint8Array(FLOOD_SPAN * FLOOD_SPAN);
// Each cell of a flood is queued once: its column, its row, the steps taken to it and how
// many cells it is from the light.
const _queue = new Int32Array(FLOOD_SPAN * FLOOD_SPAN * 4);
const _window = Array.from<Cell | undefined>({ length: WINDOW * WINDOW });

/**
 * Bounce light for the cells of a chunk: every light nearby floods out through the open
 * edges around it, losing some at each cell.
 */
export function bounceLight(
  sample: (x: number, z: number) => Cell,
  originX: number,
  originZ: number
) {
  // Separate sky exposure from the RGB light of the panels so the sky can
  // change across all loaded chunks without rebaking the maze.
  const ambient = new Float32Array(CHUNK_CELLS * CHUNK_CELLS * 4);
  let reserveBounce: Float32Array | undefined;
  let circuits: Map<number, Float32Array> | undefined;

  // A flood asks for the same few cells again and again. Keep the ones it has seen in a
  // square around the chunk, where finding one again is a single lookup.
  const cornerX = originX - HALO;
  const cornerZ = originZ - HALO;
  _window.fill(undefined);
  const cell = (x: number, z: number) => {
    const at = (z - cornerZ) * WINDOW + (x - cornerX);
    return (_window[at] ??= sample(x, z));
  };

  // How many cells lie between a cell and the chunk. A flood has BOUNCE_REACH cells to cross
  // in all, so a cell further from the chunk than it has left to go can bring it nothing.
  // Neither can any cell first reached through it, which is at least as badly placed.
  const lastX = originX + CHUNK_CELLS - 1;
  const lastZ = originZ + CHUNK_CELLS - 1;
  const away = (x: number, z: number) =>
    Math.max(0, originX - x, x - lastX) + Math.max(0, originZ - z, z - lastZ);

  let lx = 0;
  let lz = 0;
  let steps = 0;
  let crossed = 0;
  let tail = 0;
  const visit = (nx: number, nz: number, edge: Edge) => {
    const key = (nz - lz + BOUNCE_REACH) * FLOOD_SPAN + (nx - lx + BOUNCE_REACH);
    if (edge === Edge.wall || _reached[key]) return;
    if (away(nx, nz) > BOUNCE_REACH - crossed - 1) return;
    _reached[key] = 1;
    _queue[tail] = nx;
    _queue[tail + 1] = nz;
    // A doorway lets through about what two cells of open floor would
    _queue[tail + 2] = steps + (edge === Edge.doorway ? 3 : 1);
    _queue[tail + 3] = crossed + 1;
    tail += 4;
  };

  for (lz = originZ - BOUNCE_REACH; lz < originZ + CHUNK_CELLS + BOUNCE_REACH; lz++) {
    for (lx = originX - BOUNCE_REACH; lx < originX + CHUNK_CELLS + BOUNCE_REACH; lx++) {
      if (away(lx, lz) > BOUNCE_REACH) continue;
      const source = cell(lx, lz);
      const sky = source.light < 0 || source.height === 0;
      if (source.light === 0 && !sky) continue;
      if (!source.floor) continue;
      const [r, g, b] = lightColor(source.hue);
      const area = source.light < 0 ? ((2 * PANEL_HALF_SIZE) / CELL) ** 2 : 1;
      const strength = sky ? area : source.intensity * (isFailing(source.light) ? 0.45 : 1);
      let circuit = source.circuit ? circuits?.get(source.circuit) : undefined;

      _reached.fill(0);
      _queue[0] = lx;
      _queue[1] = lz;
      _queue[2] = 0;
      _queue[3] = 0;
      tail = 4;
      _reached[BOUNCE_REACH * FLOOD_SPAN + BOUNCE_REACH] = 1;
      for (let head = 0; head < tail; head += 4) {
        const x = _queue[head]!;
        const z = _queue[head + 1]!;
        steps = _queue[head + 2]!;
        crossed = _queue[head + 3]!;
        const here = cell(x, z);
        // Under a missing ceiling most of a panel's light is gone for good
        const energy = strength * KEPT[steps]! * (here.height === 0 && !sky ? 0.4 : 1);

        const cx = x - originX;
        const cz = z - originZ;
        if (cx >= 0 && cz >= 0 && cx < CHUNK_CELLS && cz < CHUNK_CELLS) {
          const at = (cz * CHUNK_CELLS + cx) * 4;
          if (sky) ambient[at + 3] += energy;
          else {
            ambient[at] += r * energy;
            ambient[at + 1] += g * energy;
            ambient[at + 2] += b * energy;
            // Keep the circuit's share of the bounce wherever it reaches,
            // including through open doors and across chunk boundaries.
            if (source.circuit) {
              if (!circuit) {
                circuits ??= new Map();
                circuit = new Float32Array(ambient.length);
                circuits.set(source.circuit, circuit);
              }
              circuit[at] += r * energy;
              circuit[at + 1] += g * energy;
              circuit[at + 2] += b * energy;
              if (steps === 0) circuit[at + 3] = 1;
            }
            if (source.reserve) {
              // Follow the same path around corners on reserve power.
              reserveBounce ??= new Float32Array(ambient.length);
              const retained = energy * source.reserve;
              reserveBounce[at] += r * retained;
              reserveBounce[at + 1] += g * retained;
              reserveBounce[at + 2] += b * retained;
            }
          }
        }
        if (steps >= BOUNCE_REACH) continue;

        visit(x + 1, z, here.east);
        visit(x - 1, z, cell(x - 1, z).east);
        visit(x, z + 1, here.north);
        visit(x, z - 1, cell(x, z - 1).north);
      }
    }
  }
  return { ambient, reserveBounce, circuits };
}
