import {
  CELL,
  CHUNK_CELLS,
  DOOR_WIDTH,
  HALL_COLUMN,
  PANEL_HALF_SIZE,
  PILLAR_HALF_SIZE,
} from '../../level/maze.ts';

/**
 * Which ceiling panels light each cell, and which walls can shade them there.
 *
 * A pixel used to find this out for itself: nine sockets to look at, and a walk across the
 * grid towards each panel in them. None of it depends on the pixel beyond the cell it is in.
 * So it is worked out here when a chunk loads, and the scene shader reads a short list:
 * the panels that reach the cell, each followed by the wall edges that can stand between.
 * A panel that no part of the cell can see is left out. One with no edges is in plain view.
 *
 * Keep the packing in step with `listedLight` in shaders/shadows.wgsl.
 */

/** A panel lights nothing further than this from it, whatever its height. See the scene shader. */
const REACH = 7.2;
/** Room for the widths the shader never lets fall to nothing. */
const SLACK = 0.02;
/** Cells either side of one that its list can depend on: three to a panel, one beside an edge. */
export const LIST_RANGE = 4;

/** The floor plan as the shaders see it: a square of cells that wraps, with a power of two to a side. */
export type FloorGrid = ReturnType<typeof createFloorGrid>;

export function createFloorGrid(size: number) {
  const cells = size * size;
  return {
    size,
    /** What stands on each cell's +X and +Z edges: 0 open, 1 wall, 2 doorway. */
    east: new Uint8Array(cells),
    north: new Uint8Array(cells),
    /** Half the width of the pillar on the cell's +X +Z corner. */
    pillar: new Float32Array(cells),
    height: new Float32Array(cells),
    /** Above zero where a panel hangs. */
    light: new Int8Array(cells),
  };
}

export const cellAt = (grid: FloorGrid, x: number, z: number) =>
  (z & (grid.size - 1)) * grid.size + (x & (grid.size - 1));

const NARROW_PILLAR = Math.fround(PILLAR_HALF_SIZE);
const HALL_PILLAR = Math.fround(HALL_COLUMN);

function pillarCode(halfWidth: number) {
  if (halfWidth === 0) return 0;
  if (halfWidth === NARROW_PILLAR) return 1;
  if (halfWidth === HALL_PILLAR) return 2;
  throw new Error(`No code for a pillar ${halfWidth} m wide.`);
}

// Where the line at `line` cuts the segments from the corners of one box to those of
// another, along the line. Both boxes lie to one side of it or touch it.
let _low = 0;
let _high = 0;
function span(
  line: number,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  c0: number,
  c1: number,
  d0: number,
  d1: number
) {
  _low = Infinity;
  _high = -Infinity;
  for (let i = 0; i < 16; i++) {
    const fromAcross = i & 1 ? a1 : a0;
    const fromAlong = i & 2 ? b1 : b0;
    const toAcross = i & 4 ? c1 : c0;
    const toAlong = i & 8 ? d1 : d0;
    const at = fromAlong + ((toAlong - fromAlong) * (line - fromAcross)) / (toAcross - fromAcross);
    if (at < _low) _low = at;
    if (at > _high) _high = at;
  }
}

// The same for segments that all end at one point. Four of them are distinct, and the least and
// the greatest of those are what the sixteen would give.
function spanToPoint(
  line: number,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  toAcross: number,
  toAlong: number
) {
  _low = Infinity;
  _high = -Infinity;
  for (let i = 0; i < 4; i++) {
    const fromAcross = i & 1 ? a1 : a0;
    const fromAlong = i & 2 ? b1 : b0;
    const at = fromAlong + ((toAlong - fromAlong) * (line - fromAcross)) / (toAcross - fromAcross);
    if (at < _low) _low = at;
    if (at > _high) _high = at;
  }
}

/**
 * Appends one panel's entry for the cell at (cx, cz) to `out`, if it can light the cell.
 * The panel hangs in the cell at (sx, sz). With `hidden`, a panel behind a wall is listed too.
 */
function listLight(
  grid: FloorGrid,
  cx: number,
  cz: number,
  sx: number,
  sz: number,
  out: number[],
  hidden: boolean
) {
  const socket = cellAt(grid, sx, sz);
  if (grid.light[socket]! <= 0) return false;
  const height = grid.height[socket]! - 0.008;
  const reach = Math.max(REACH, height + 3.2) + 0.001;
  const lightX = (sx + 0.5) * CELL;
  const lightZ = (sz + 0.5) * CELL;
  const gapX = Math.max(cx * CELL - lightX, 0, lightX - (cx + 1) * CELL);
  const gapZ = Math.max(cz * CELL - lightZ, 0, lightZ - (cz + 1) * CELL);
  if (gapX * gapX + gapZ * gapZ >= reach * reach) return false;

  const head = out.length;
  out.push(0);
  let walls = head + 1;
  // Lines of constant x first, then of constant z. `across` is the axis a ray crosses the
  // line on, and `along` the axis the line runs on.
  for (let axis = 0; axis < 2; axis++) {
    const alongX = axis === 0;
    const cellAcross = alongX ? cx : cz;
    const cellAlong = alongX ? cz : cx;
    const socketAcross = alongX ? sx : sz;
    const lightAcross = alongX ? lightX : lightZ;
    const lightAlong = alongX ? lightZ : lightX;
    const edges = alongX ? grid.east : grid.north;
    const forward = socketAcross > cellAcross;
    const first = forward ? cellAcross + 1 : socketAcross + 1;
    const last = forward ? socketAcross : cellAcross;
    const at = (line: number, along: number) =>
      alongX ? cellAt(grid, line - 1, along) : cellAt(grid, along, line - 1);
    for (let line = first; line <= last; line++) {
      const a0 = cellAcross * CELL;
      const b0 = cellAlong * CELL;
      // Light gets round the end of a wall only where the end lies within the cone from the
      // surface to the panel. Every such cone lies within the hull of the cell and the panel.
      // Where one stretch of wall spans that hull, nothing in the cell sees the panel at all.
      span(
        line * CELL,
        a0,
        a0 + CELL,
        b0,
        b0 + CELL,
        lightAcross - PANEL_HALF_SIZE,
        lightAcross + PANEL_HALF_SIZE,
        lightAlong - PANEL_HALF_SIZE,
        lightAlong + PANEL_HALF_SIZE
      );
      const low = _low - SLACK;
      const high = _high + SLACK;
      let walled = !hidden;
      for (let along = Math.floor(low / CELL); along <= Math.floor(high / CELL) && walled; along++) {
        const edge = edges[at(line, along)]!;
        if (edge === 0) walled = false;
        if (edge === 2) {
          const middle = (along + 0.5) * CELL;
          if (middle + DOOR_WIDTH / 2 > low && middle - DOOR_WIDTH / 2 < high) walled = false;
        }
      }
      if (walled) {
        out.length = head;
        return false;
      }

      // The edges a ray from the cell to the middle of the panel can cross on this line.
      spanToPoint(line * CELL, a0, a0 + CELL, b0, b0 + CELL, lightAcross, lightAlong);
      const from = Math.floor((_low - 1e-4) / CELL);
      const to = Math.floor((_high + 1e-4) / CELL);
      for (let along = from; along <= to; along++) {
        const owner = at(line, along);
        const edge = edges[owner]!;
        const before = at(line, along - 1);
        const after = at(line, along + 1);
        const joinsBefore = edges[before]! > 0;
        const joinsAfter = edges[after]! > 0;
        const pillarBefore = pillarCode(grid.pillar[before]!);
        const pillarAfter = pillarCode(grid.pillar[owner]!);
        // A ceiling lower than the panel cuts its light off at the far side of the cell beneath.
        const left = forward ? owner : alongX ? cellAt(grid, line, along) : cellAt(grid, along, line);
        const roof = grid.height[left]!;
        const lowered = roof > 0 && height > roof;
        // An opening with nothing at either end of it lets everything through.
        if (!edge && !lowered && !joinsBefore && !joinsAfter && !pillarBefore && !pillarAfter)
          continue;
        const word =
          (axis ^ 1) |
          ((line - cellAcross + 8) << 1) |
          ((along - cellAlong + 8) << 5) |
          (edge << 9) |
          (Number(joinsBefore) << 11) |
          (Number(joinsAfter) << 12) |
          (pillarBefore << 13) |
          (pillarAfter << 15) |
          (Number(lowered) << 17);
        // Walls first: the shader stops at the first edge that lets nothing through.
        if (edge === 1) {
          out.push(out[walls]!);
          out[walls++] = word;
        } else out.push(word);
      }
    }
  }
  const count = out.length - head - 1;
  if (count > 31) throw new Error('A panel has more edges in its way than its entry can count.');
  out[head] = (sx - cx + 8) | ((sz - cz + 8) << 4) | (count << 8);
  return true;
}

/**
 * Appends the list for the cell at (cx, cz) to `out` and returns how many panels are in it.
 * Panels hang in every other cell, and a pixel takes the three nearest each way. `hidden`
 * keeps the panels that no part of the cell can see, for a view that weighs what they would
 * have given.
 */
export function listCell(grid: FloorGrid, cx: number, cz: number, out: number[], hidden = false) {
  let count = 0;
  const startX = cx & 1 ? cx - 3 : cx - 2;
  const startZ = cz & 1 ? cz - 3 : cz - 2;
  for (let sz = startZ; sz <= cz + 3; sz += 2) {
    for (let sx = startX; sx <= cx + 3; sx += 2) {
      if (listLight(grid, cx, cz, sx, sz, out, hidden)) count++;
    }
  }
  return count;
}

const CHUNK_AREA = CHUNK_CELLS * CHUNK_CELLS;

type Region = {
  /** The chunk these lists are for. Another one a whole grid away shares its place in the buffer. */
  x: number;
  z: number;
  /** Where the chunk's words start in the buffer, after the table. Negative until it has a place. */
  offset: number;
  capacity: number;
  words: Uint32Array;
  /** Where each cell's list starts within `words`, and past the last of them, where they end. */
  starts: Uint16Array;
  counts: Uint8Array;
};

export type LightLists = ReturnType<typeof createLightLists>;

/**
 * Keeps the lists of every loaded chunk in one buffer for the scene shader. The buffer opens
 * with a word for each cell of the grid: where its list starts, and how many panels it holds.
 */
export function createLightLists(device: GPUDevice, size: number) {
  const grid = createFloorGrid(size);
  const across = size / CHUNK_CELLS;
  const table = new Uint32Array(size * size);
  const stale = new Uint8Array(size * size);
  const regions = new Map<number, Region>();
  const pending = new Set<number>();
  const scratch: number[] = [];
  let hidden = false;
  let capacity = 1 << 16;
  const createBuffer = () =>
    device.createBuffer({
      label: 'Light lists',
      size: (table.length + capacity) * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  let buffer = createBuffer();

  const slotOf = (chunkX: number, chunkZ: number) =>
    (chunkZ & (across - 1)) * across + (chunkX & (across - 1));
  const cornerOf = (slot: number) =>
    (Math.floor(slot / across) * size + (slot % across)) * CHUNK_CELLS;

  /** Marks every cell whose list can depend on the cells from (x0, z0) to (x1, z1). */
  function touch(x0: number, z0: number, x1: number, z1: number) {
    for (let z = z0 - LIST_RANGE; z <= z1 + LIST_RANGE; z++) {
      for (let x = x0 - LIST_RANGE; x <= x1 + LIST_RANGE; x++) stale[cellAt(grid, x, z)] = 1;
    }
    const low = (v: number) => Math.floor((v - LIST_RANGE) / CHUNK_CELLS);
    const high = (v: number) => Math.floor((v + LIST_RANGE) / CHUNK_CELLS);
    for (let z = low(z0); z <= high(z1); z++) {
      for (let x = low(x0); x <= high(x1); x++) pending.add(slotOf(x, z));
    }
  }

  // Works out the lists of the chunk's cells that are out of date, and keeps the rest.
  function rebuild(slot: number, region: Region) {
    const corner = cornerOf(slot);
    const starts = new Uint16Array(CHUNK_AREA + 1);
    scratch.length = 0;
    for (let index = 0; index < CHUNK_AREA; index++) {
      const column = index % CHUNK_CELLS;
      const row = (index - column) / CHUNK_CELLS;
      const cell = corner + row * size + column;
      starts[index] = scratch.length;
      if (stale[cell]) {
        stale[cell] = 0;
        region.counts[index] = listCell(grid, cell % size, Math.floor(cell / size), scratch, hidden);
      } else {
        for (let i = region.starts[index]!; i < region.starts[index + 1]!; i++)
          scratch.push(region.words[i]!);
      }
    }
    starts[CHUNK_AREA] = scratch.length;
    region.starts = starts;
    if (scratch.length > region.words.length) region.words = new Uint32Array(scratch.length * 2);
    region.words.set(scratch);
  }

  // The first gap between the chunks already placed that is wide enough.
  function place(region: Region) {
    const placed = Array.from(regions.values())
      .filter((other) => other.offset >= 0)
      .sort((a, b) => a.offset - b.offset);
    let offset = 0;
    for (const other of placed) {
      if (other.offset - offset >= region.capacity) break;
      offset = other.offset + other.capacity;
    }
    if (offset + region.capacity > capacity) return false;
    region.offset = offset;
    return true;
  }

  function upload(slot: number, region: Region) {
    const corner = cornerOf(slot);
    const length = region.starts[CHUNK_AREA]!;
    const base = table.length + region.offset;
    for (let index = 0; index < CHUNK_AREA; index++) {
      const column = index % CHUNK_CELLS;
      const row = (index - column) / CHUNK_CELLS;
      table[corner + row * size + column] =
        ((base + region.starts[index]!) << 5) | region.counts[index]!;
    }
    for (let row = 0; row < CHUNK_CELLS; row++) {
      const at = corner + row * size;
      device.queue.writeBuffer(buffer, at * 4, table, at, CHUNK_CELLS);
    }
    if (length) device.queue.writeBuffer(buffer, base * 4, region.words, 0, length);
  }

  // Lays every chunk's words end to end, in a larger buffer if they have outgrown this one.
  function repack() {
    let total = 0;
    for (const region of regions.values()) total += region.capacity;
    if (total > capacity) {
      while (total > capacity) capacity *= 2;
      buffer.destroy();
      buffer = createBuffer();
    }
    let offset = 0;
    for (const [slot, region] of regions) {
      region.offset = offset;
      offset += region.capacity;
      upload(slot, region);
    }
  }

  return {
    get buffer() {
      return buffer;
    },
    /** Records what the shaders are told about the cell at (x, z). */
    set(
      x: number,
      z: number,
      east: number,
      north: number,
      pillar: number,
      height: number,
      light: number
    ) {
      const cell = cellAt(grid, x, z);
      const narrow = Math.fround(pillar);
      const tall = Math.fround(height);
      if (
        grid.east[cell] === east &&
        grid.north[cell] === north &&
        grid.pillar[cell] === narrow &&
        grid.height[cell] === tall &&
        grid.light[cell] === light
      )
        return;
      grid.east[cell] = east;
      grid.north[cell] = north;
      grid.pillar[cell] = narrow;
      grid.height[cell] = tall;
      grid.light[cell] = light;
      touch(x, z, x, z);
    },
    /** Starts keeping lists for a chunk. Its cells are those last given to `set`. */
    load(chunkX: number, chunkZ: number) {
      const slot = slotOf(chunkX, chunkZ);
      const corner = cornerOf(slot);
      for (let row = 0; row < CHUNK_CELLS; row++)
        stale.fill(1, corner + row * size, corner + row * size + CHUNK_CELLS);
      regions.set(slot, {
        x: chunkX,
        z: chunkZ,
        offset: -1,
        capacity: 0,
        words: new Uint32Array(0),
        starts: new Uint16Array(CHUNK_AREA + 1),
        counts: new Uint8Array(CHUNK_AREA),
      });
      pending.add(slot);
    },
    unload(chunkX: number, chunkZ: number) {
      const slot = slotOf(chunkX, chunkZ);
      const region = regions.get(slot);
      // A chunk loaded since may already have taken its place.
      if (region?.x !== chunkX || region.z !== chunkZ) return;
      regions.delete(slot);
      const corner = cornerOf(slot);
      for (let row = 0; row < CHUNK_CELLS; row++) {
        const at = corner + row * size;
        table.fill(0, at, at + CHUNK_CELLS);
        device.queue.writeBuffer(buffer, at * 4, table, at, CHUNK_CELLS);
      }
    },
    /**
     * Calls `visit` with the place of every panel that can light something this far around a
     * point. One that can light more than one of the cells there comes up for each.
     */
    panelsAt(x: number, z: number, radius: number, visit: (sx: number, sz: number) => void) {
      for (let cz = Math.floor((z - radius) / CELL); cz <= Math.floor((z + radius) / CELL); cz++) {
        for (let cx = Math.floor((x - radius) / CELL); cx <= Math.floor((x + radius) / CELL); cx++) {
          const region = regions.get(
            slotOf(Math.floor(cx / CHUNK_CELLS), Math.floor(cz / CHUNK_CELLS))
          );
          if (!region) continue;
          const index = (cz & (CHUNK_CELLS - 1)) * CHUNK_CELLS + (cx & (CHUNK_CELLS - 1));
          let at = region.starts[index]!;
          for (let i = 0; i < region.counts[index]!; i++) {
            const head = region.words[at]!;
            visit(cx + (head & 15) - 8, cz + ((head >> 4) & 15) - 8);
            at += 1 + ((head >> 8) & 31);
          }
        }
      }
    },
    /** Whether to list the panels a cell cannot see. The shadow view weighs them. */
    keepHidden(keep: boolean) {
      if (hidden === keep) return;
      hidden = keep;
      for (const slot of regions.keys()) {
        const corner = cornerOf(slot);
        for (let row = 0; row < CHUNK_CELLS; row++)
          stale.fill(1, corner + row * size, corner + row * size + CHUNK_CELLS);
        pending.add(slot);
      }
    },
    /** Brings the buffer up to date. Returns true if it had to be replaced by a larger one. */
    flush() {
      if (!pending.size) return false;
      const before = buffer;
      let crowded = false;
      for (const slot of pending) {
        const region = regions.get(slot);
        if (!region) continue;
        rebuild(slot, region);
        const length = region.starts[CHUNK_AREA]!;
        if (region.offset < 0 || length > region.capacity) {
          // Leave room to grow, so a change next door seldom moves the chunk.
          region.offset = -1;
          region.capacity = Math.ceil((length * 1.25 + 1) / 64) * 64;
          crowded ||= !place(region);
        }
        if (!crowded) upload(slot, region);
      }
      pending.clear();
      if (crowded) repack();
      return buffer !== before;
    },
    /** Words in use and in the buffer, for sizing it. */
    usage() {
      let used = 0;
      for (const region of regions.values()) used += region.starts[CHUNK_AREA]!;
      return { used, capacity, chunks: regions.size };
    },
  };
}
