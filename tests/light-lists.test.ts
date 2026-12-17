/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  cellAt,
  createFloorGrid,
  listCell,
  type FloorGrid,
} from '../src/frontends/webgpu/light-lists.ts';
import {
  CELL,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  HALL_COLUMN,
  HALL_HEIGHT,
  PANEL_HALF_SIZE,
  PILLAR_HALF_SIZE,
  WALL_THICKNESS,
} from '../src/level/maze.ts';

// The shader's wall test, line for line, so that a list can be held against the walk it replaces.
// See shaders/shadows.wgsl.

type Point = [x: number, y: number, z: number];

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

function smoothstep(low: number, high: number, v: number) {
  const t = clamp((v - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
}

function edgeCover(
  edge: number,
  continuation: [boolean, boolean],
  pillars: [number, number],
  local: number,
  alongX: boolean,
  hitY: number,
  direction: [number, number],
  travel: number,
  spread: number,
  vertical: number
) {
  const cosine = Math.abs(alongX ? direction[0] : direction[1]);
  const sine = alongX ? direction[1] : direction[0];
  const diagonal = cosine + Math.abs(sine);
  const cap = WALL_THICKNESS * 0.5 * diagonal;
  const radius = Math.max(0.002, travel * spread);
  let visible = 0;
  let mask = 0;
  for (let end = 0; end < 2; end++) {
    const side = end ? -1 : 1;
    const reach = end ? CELL - local : local;
    const gap = reach * cosine;
    const depth = travel - reach * side * sine;
    const skew = side * Math.sign(sine) * (Math.abs(sine) - cosine);
    if (edge !== 0) {
      const width = Math.max(0.002, (depth - skew * (WALL_THICKNESS * 0.5)) * spread);
      if (!continuation[end]) visible += smoothstep(-width, width, -gap - cap);
      continue;
    }
    const halfWidth = continuation[end] ? WALL_THICKNESS * 0.5 : pillars[end]!;
    const extent = halfWidth * diagonal;
    const nearWidth = Math.max(0.002, (depth + halfWidth * skew) * spread);
    const farWidth = Math.max(0.002, (depth - halfWidth * skew) * spread);
    const near = smoothstep(-nearWidth, nearWidth, extent - gap);
    const far = smoothstep(-farWidth, farWidth, -extent - gap);
    const behind = reach - side * sine * travel > halfWidth;
    if (!(behind && side * sine > 0)) mask += near - (continuation[end] ? 0 : far);
  }
  if (edge === 0) return clamp(1 - mask, 0, 1);
  if (edge === 2) {
    const jamb = (0.5 * DOOR_WIDTH - Math.abs(local - 0.5 * CELL)) * cosine;
    visible +=
      smoothstep(-radius, radius, jamb) * smoothstep(-vertical, vertical, DOOR_HEIGHT - hitY);
  }
  return Math.min(1, visible);
}

/** `transmission` for a panel: walks the grid from p to q. */
function walk(grid: FloorGrid, p: Point, q: Point) {
  const delta = [q[0] - p[0], q[2] - p[2]];
  const dir = delta.map((d) => (d >= 0 ? 1 : -1));
  const stepT = delta.map((d) => CELL / Math.max(Math.abs(d), 1e-6));
  const cell = [Math.floor(p[0] / CELL), Math.floor(p[2] / CELL)];
  const t = [0, 1].map((i) => {
    const within = p[i * 2]! / CELL - cell[i]!;
    return stepT[i]! * (dir[i]! > 0 ? 1 - within : within);
  });
  const distance = Math.max(Math.hypot(delta[0]!, delta[1]!), 1e-6);
  const direction: [number, number] = [delta[0]! / distance, delta[1]! / distance];
  let visibility = 1;
  for (let i = 0; i < 8; i++) {
    const at = Math.min(t[0]!, t[1]!);
    if (at >= 1) break;
    const alongX = t[0]! < t[1]!;
    const axis = alongX ? 0 : 1;
    const hit = p.map((v, k) => v + (q[k]! - v) * at);
    const radius = Math.max(0.002, at * PANEL_HALF_SIZE);
    const vertical = Math.max(
      0.002,
      (radius * (q[1] - p[1])) / Math.max(Math.abs(delta[axis]!), 0.001)
    );
    const roof = grid.height[cellAt(grid, cell[0]!, cell[1]!)]!;
    if (roof > 0 && q[1] > roof) {
      visibility = Math.min(visibility, smoothstep(-vertical, vertical, roof - hit[1]!));
      if (visibility <= 0) return 0;
    }
    const owner = [...cell];
    if (dir[axis]! < 0) owner[axis]!--;
    const edges = alongX ? grid.east : grid.north;
    const before = alongX ? [owner[0]!, owner[1]! - 1] : [owner[0]! - 1, owner[1]!];
    const after = alongX ? [owner[0]!, owner[1]! + 1] : [owner[0]! + 1, owner[1]!];
    const visible = edgeCover(
      edges[cellAt(grid, owner[0]!, owner[1]!)]!,
      [
        edges[cellAt(grid, before[0]!, before[1]!)]! > 0,
        edges[cellAt(grid, after[0]!, after[1]!)]! > 0,
      ],
      [
        grid.pillar[cellAt(grid, before[0]!, before[1]!)]!,
        grid.pillar[cellAt(grid, owner[0]!, owner[1]!)]!,
      ],
      hit[alongX ? 2 : 0]! - owner[alongX ? 1 : 0]! * CELL,
      alongX,
      hit[1]!,
      direction,
      at * distance,
      PANEL_HALF_SIZE / distance,
      vertical
    );
    visibility = Math.min(visibility, visible);
    if (visibility <= 0) return 0;
    cell[axis]! += dir[axis]!;
    t[axis]! += stepT[axis]!;
  }
  return visibility;
}

const PILLARS = [0, Math.fround(PILLAR_HALF_SIZE), Math.fround(HALL_COLUMN)];

/** `listedLight`: the same answer from the edges listed for the cell at `home`. */
function listed(
  grid: FloorGrid,
  words: number[],
  first: number,
  end: number,
  home: number[],
  p: Point,
  q: Point
) {
  const delta = [q[0] - p[0], q[2] - p[2]];
  const distance = Math.max(Math.hypot(delta[0]!, delta[1]!), 1e-6);
  const direction: [number, number] = [delta[0]! / distance, delta[1]! / distance];
  let visibility = 1;
  for (let i = first; i < end; i++) {
    const word = words[i]!;
    const alongX = (word & 1) === 1;
    const axis = alongX ? 0 : 1;
    const line = home[axis]! + ((word >> 1) & 15) - 8;
    const owner = home[1 - axis]! + ((word >> 5) & 15) - 8;
    const at = (line * CELL - p[axis * 2]!) / delta[axis]!;
    const hit = p.map((v, k) => v + (q[k]! - v) * at);
    const along = hit[alongX ? 2 : 0]!;
    if (Math.floor(along / CELL) !== owner) continue;
    const radius = Math.max(0.002, at * PANEL_HALF_SIZE);
    const vertical = Math.max(
      0.002,
      (radius * (q[1] - p[1])) / Math.max(Math.abs(delta[axis]!), 0.001)
    );
    if (word & 0x20000) {
      const across = delta[axis]! > 0 ? line - 1 : line;
      const roof = grid.height[alongX ? cellAt(grid, across, owner) : cellAt(grid, owner, across)]!;
      visibility = Math.min(visibility, smoothstep(-vertical, vertical, roof - hit[1]!));
      if (visibility <= 0) return 0;
    }
    const visible = edgeCover(
      (word >> 9) & 3,
      [(word & 0x800) !== 0, (word & 0x1000) !== 0],
      [PILLARS[(word >> 13) & 3]!, PILLARS[(word >> 15) & 3]!],
      along - owner * CELL,
      alongX,
      hit[1]!,
      direction,
      at * distance,
      PANEL_HALF_SIZE / distance,
      vertical
    );
    visibility = Math.min(visibility, visible);
    if (visibility <= 0) return 0;
  }
  return visibility;
}

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** A floor of rooms, corridors, doorways, pillars and halls with lowered ceilings, at random. */
function scatter(seed: number, walls: number) {
  const roll = random(seed);
  const grid = createFloorGrid(32);
  for (let i = 0; i < grid.east.length; i++) {
    const edge = () => (roll() < walls ? (roll() < 0.2 ? 2 : 1) : 0);
    grid.east[i] = edge();
    grid.north[i] = edge();
    grid.pillar[i] = roll() < 0.06 ? PILLARS[1 + Math.floor(roll() * 2)]! : 0;
    const height = roll();
    grid.height[i] = height < 0.7 ? 2.7 : height < 0.8 ? 2.56 : height < 0.9 ? 3.15 : HALL_HEIGHT;
    const even = !((i % 32) & 1) && !(Math.floor(i / 32) & 1);
    grid.light[i] = even ? [-1, 0, 1, 1, 1, 2, 3][Math.floor(roll() * 7)]! : 0;
  }
  // Longer runs of wall, so that some panels are wholly out of sight.
  for (let run = 0; run < 24; run++) {
    const x = Math.floor(roll() * 32);
    const z = Math.floor(roll() * 32);
    const east = roll() < 0.5;
    for (let i = 0; i < 2 + roll() * 5; i++) {
      if (east) grid.east[cellAt(grid, x, z + i)] = 1;
      else grid.north[cellAt(grid, x + i, z)] = 1;
    }
  }
  return { grid, roll };
}

function grazesCorner(p: Point, q: Point) {
  const crossings = [0, 2].map((k) => {
    const at: number[] = [];
    const low = Math.min(p[k]!, q[k]!);
    const high = Math.max(p[k]!, q[k]!);
    for (let line = Math.ceil(low / CELL); line * CELL <= high; line++)
      at.push((line * CELL - p[k]!) / (q[k]! - p[k]!));
    return at;
  });
  return crossings[0]!.some((x) => crossings[1]!.some((z) => Math.abs(x - z) < 1e-7));
}

/** A cell's list, as the shader reads it: where each panel's edges start and end. */
function read(grid: FloorGrid, cx: number, cz: number) {
  const words: number[] = [];
  const count = listCell(grid, cx, cz, words);
  const entries = new Map<number, [first: number, end: number]>();
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const head = words[cursor]!;
    const first = cursor + 1;
    cursor = first + ((head >> 8) & 31);
    entries.set(cellAt(grid, cx + (head & 15) - 8, cz + ((head >> 4) & 15) - 8), [first, cursor]);
  }
  assert.equal(cursor, words.length);
  return { words, entries };
}

/** Holds lists against the walk at points all over the cell at (cx, cz). Returns what it met. */
function compare(grid: FloorGrid, roll: () => number, cx: number, cz: number, points: number) {
  const met = { lit: 0, dark: 0, part: 0 };
  for (let n = 0; n < points; n++) {
    // Now and then on the very edge of the cell, where a ray starts on a grid line.
    const within = () => (roll() < 0.1 ? 0 : roll() < 0.1 ? 1 - 1e-9 : roll());
    const p: Point = [(cx + within()) * CELL, roll() * 2.5, (cz + within()) * CELL];
    // The shader takes the list of the cell the point falls in, which rounding can make the next one.
    const home = [Math.floor(p[0] / CELL), Math.floor(p[2] / CELL)];
    const { words, entries } = read(grid, home[0]!, home[1]!);
    const nearest = [0, 2].map((k) => Math.round((p[k]! / CELL - 0.5) * 0.5) * 2);
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const sx = nearest[0]! + 2 * i;
        const sz = nearest[1]! + 2 * j;
        const socket = cellAt(grid, sx, sz);
        if (grid.light[socket]! < 0.5) {
          assert.ok(!entries.has(socket), 'an empty socket is on the list');
          continue;
        }
        const q: Point = [(sx + 0.5) * CELL, grid.height[socket]! - 0.008, (sz + 0.5) * CELL];
        const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        if (q[1] <= p[1] || d >= Math.max(7.2, q[1] + 3.2)) continue;
        // Through the very corner of a cell, the walk takes one way round it and a list may
        // take the other. Both are right, and they can differ where the ceilings do.
        if (grazesCorner(p, q)) continue;
        const expected = walk(grid, p, q);
        const entry = entries.get(socket);
        const actual = entry ? listed(grid, words, entry[0], entry[1], home, p, q) : 0;
        if (Math.abs(expected - actual) > 1e-6) {
          assert.fail(
            `cell ${home.join(',')} panel ${sx},${sz} from ${p.map((v) => v.toFixed(4)).join(',')}: walked ${expected}, listed ${actual}` +
              (entry ? '' : ' (left off the list)')
          );
        }
        if (expected === 0) met.dark++;
        else if (expected === 1) met.lit++;
        else met.part++;
      }
    }
  }
  return met;
}

await test('a cell on open ground lists every panel in reach with nothing in the way', () => {
  const grid = createFloorGrid(32);
  grid.height.fill(2.7);
  for (let z = 0; z < 32; z += 2) for (let x = 0; x < 32; x += 2) grid.light[cellAt(grid, x, z)] = 1;
  const even: number[] = [];
  assert.equal(listCell(grid, 8, 8, even), 9);
  assert.equal(even.length, 9);
  // Between sockets, the pixels in each half of the cell take a different three.
  const odd: number[] = [];
  assert.equal(listCell(grid, 9, 8, odd), 12);
  assert.equal(odd.length, 12);
});

await test('a panel behind an unbroken wall is left off the list', () => {
  const grid = createFloorGrid(32);
  grid.height.fill(2.7);
  grid.light[cellAt(grid, 10, 8)] = 1;
  for (let z = 6; z <= 10; z++) grid.east[cellAt(grid, 8, z)] = 1;
  const words: number[] = [];
  assert.equal(listCell(grid, 8, 8, words), 0);
  // A doorway in it lets the panel through, and so does the end of the wall.
  grid.east[cellAt(grid, 8, 8)] = 2;
  assert.equal(listCell(grid, 8, 8, words), 1);
  words.length = 0;
  assert.equal(listCell(grid, 8, 10, words), 1);
});

await test('lists give what walking the grid gives, among scattered walls', () => {
  const total = { lit: 0, dark: 0, part: 0 };
  for (const [seed, walls] of [
    [1, 0.08],
    [2, 0.2],
    [3, 0.35],
    [4, 0.5],
  ] as const) {
    const { grid, roll } = scatter(seed, walls);
    for (let n = 0; n < 400; n++) {
      const met = compare(grid, roll, Math.floor(roll() * 32), Math.floor(roll() * 32), 40);
      for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += met[key];
    }
  }
  // Every kind of answer has to have come up for the comparison to mean anything.
  assert.ok(total.lit > 10000 && total.dark > 10000 && total.part > 10000, JSON.stringify(total));
});
