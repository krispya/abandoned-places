/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildChunkMesh } from '../src/frontends/webgpu/geometry.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { materialId, type MaterialName } from '../src/level/catalog.ts';
import {
  CELL,
  CHUNK_CELLS,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  Edge,
  cellAt,
  createMaze,
  type Cell,
} from '../src/level/maze.ts';

function mesh(...cells: Partial<Cell>[]) {
  const base = cellAt({ seed: 9 }, 0, 0);
  const plan = {
    cells: cells.map((cell) => ({
      ...base,
      east: Edge.open,
      north: Edge.open,
      pillar: false,
      door: false,
      ...cell,
    })),
    ambient: new Float32Array(cells.length * 4),
  };
  return faces(buildChunkMesh(0, 0, plan, () => 1));
}

function faces({ vertices, indices, batches }: ReturnType<typeof buildChunkMesh>) {
  return (material: MaterialName) => {
    const batch = batches.find((batch) => batch.material === materialId(material))!;
    return Array.from(
      indices.subarray(batch.firstIndex, batch.firstIndex + batch.indexCount),
      (i) => {
        const at = i * VERTEX_FLOATS;
        return vertices.subarray(at, at + VERTEX_FLOATS);
      }
    );
  };
}

// Match by position so that the two sides of a UV seam may use distinct vertices.
function checkJoins(points: Float32Array[]) {
  const unmatched = new Set<string>();
  for (let i = 0; i < points.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = points[i + j]!;
      const b = points[i + ((j + 1) % 3)]!;
      assert.ok(a.every(Number.isFinite));
      assert.ok(Math.abs(Math.hypot(a[3]!, a[4]!, a[5]!) - 1) < 1e-6);
      if (!a[1] && !b[1]) continue; // open against the floor
      const from = a.subarray(0, 3).join(',');
      const to = b.subarray(0, 3).join(',');
      assert.notEqual(from, to);
      if (!unmatched.delete(to + '/' + from)) unmatched.add(from + '/' + to);
    }
  }
  assert.equal(unmatched.size, 0);
}

await test('both orientations of the mitred frame keep the full opening clear', () => {
  for (const edge of ['north', 'east'] as const) {
    const frame = mesh({ [edge]: Edge.doorway })('frame');
    checkJoins(frame);
    const across = edge === 'north' ? 0 : 2;
    const depth = edge === 'north' ? 2 : 0;
    // The jambs and the head both turn toward the face of the casing.
    for (const axis of [across, 1]) {
      assert.ok(frame.some((p) => Math.abs(p[3 + axis]!) > 0.5 && Math.abs(p[3 + depth]!) > 0.5));
    }
    for (const p of frame) {
      assert.ok(
        p[1]! >= DOOR_HEIGHT - 1e-6 || Math.abs(p[across]! - CELL / 2) >= DOOR_WIDTH / 2 - 1e-6
      );
    }
  }
});

await test('only exposed wall ends turn the paper and the skirting wraps the corner', () => {
  const wall = { north: Edge.wall };
  const run = mesh(wall, wall);
  const paper = run('wallpaper');
  const curved = paper.filter((v) => v[3] && v[5]);
  assert.ok(curved.length > 0);
  assert.ok(curved.every((v) => v[0]! < 0 || v[0]! > 2 * CELL));
  for (const p of paper) {
    if (Math.abs(p[5]!) === 1) assert.equal(p[6], p[0]! * p[5]!);
  }
  const trim = mesh(wall)('trim');
  checkJoins(trim);
  assert.ok(trim.some((v) => v[4] === 1));
  checkJoins(mesh({ pillar: true })('trim'));
});

// Each upright quad has one lower edge. Two such edges on the same line must
// never cover the same interval, even when their materials happen to match.
function checkNoOverlap(points: Float32Array[]) {
  const lines = new Map<string, [number, number][]>();
  for (let i = 0; i < points.length; i += 3) {
    const a = points[i]!,
      b = points[i + 1]!,
      c = points[i + 2]!;
    if (a[1] !== b[1] || a[1]! >= c[1]!) continue;
    const axis = a[0] === b[0] ? 0 : a[2] === b[2] ? 2 : -1;
    if (axis < 0) continue;
    const key = `${axis},${a[axis]},${a[1]}`;
    const intervals = lines.get(key) ?? [];
    const u = a[2 - axis]!,
      v = b[2 - axis]!;
    const start = Math.min(u, v),
      end = Math.max(u, v);
    for (const [lo, hi] of intervals)
      assert.ok(Math.min(end, hi) - Math.max(start, lo) < 1e-6, `overlap at ${key}`);
    intervals.push([start, end]);
    lines.set(key, intervals);
  }
}

await test('wall faces meet without overlap and the skirting stays closed at every junction', () => {
  for (let mask = 1; mask < 16; mask++) {
    const cells: Partial<Cell>[] = Array.from({ length: CHUNK_CELLS + 1 }, () => ({}));
    if (mask & 1) cells[0]!.north = Edge.wall;
    if (mask & 2) cells[0]!.east = Edge.wall;
    if (mask & 4) cells[1]!.north = Edge.wall;
    if (mask & 8) cells[CHUNK_CELLS]!.east = Edge.wall;
    const run = mesh(...cells);
    checkJoins(run('trim'));
    checkNoOverlap(run('wallpaper'));
    checkNoOverlap(run('trim'));
  }
});

await test('both sides of an outside corner reach the highest ceiling and lowest floor', () => {
  const cells: Partial<Cell>[] = Array.from({ length: CHUNK_CELLS + 2 }, () => ({}));
  cells[0] = { north: Edge.wall, east: Edge.wall };
  cells[CHUNK_CELLS + 1] = { height: 5.25, descent: { x: 1, z: 1, steps: 0, depth: 0.5 } };
  const run = mesh(...cells);
  for (const [material, y] of [
    ['wallpaper', 5.25],
    ['panelling', -0.5],
  ] as const) {
    const corner = run(material).filter((v) => v[0]! > CELL && v[2]! > CELL && v[1] === y);
    assert.ok(corner.some((v) => v[3] === 1));
    assert.ok(corner.some((v) => v[5] === 1));
    checkNoOverlap(run(material));
  }
});

await test('the office wall meets its doorway at the chunk boundary without overlapping', () => {
  const layout = createMaze(47);
  const paper = [];
  const trim = [];
  for (const cx of [-1, 0]) {
    const cells = Array.from({ length: CHUNK_CELLS ** 2 }, (_, i) =>
      cellAt(layout, cx * CHUNK_CELLS + (i % CHUNK_CELLS), -CHUNK_CELLS + Math.floor(i / CHUNK_CELLS))
    );
    const plan = { cells, ambient: new Float32Array(cells.length * 4) };
    const run = faces(buildChunkMesh(cx, -1, plan, () => 1, layout));
    paper.push(...run('wallpaper'));
    trim.push(...run('trim'));
  }
  checkNoOverlap(paper);
  checkNoOverlap(trim);
});
