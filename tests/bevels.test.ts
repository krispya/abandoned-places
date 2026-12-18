/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildChunkMesh } from '../src/frontends/webgpu/geometry.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { materialId, type MaterialName } from '../src/level/catalog.ts';
import { CELL, DOOR_HEIGHT, DOOR_WIDTH, Edge, cellAt, type Cell } from '../src/level/maze.ts';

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
  const { vertices, indices, batches } = buildChunkMesh(0, 0, plan, () => 1);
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
