/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadGltf } from '../src/frontends/webgpu/gltf.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { DETAIL_LEVELS } from '../src/frontends/webgpu/mesh-file.ts';
import { buildModelIndices } from '../src/frontends/webgpu/model-mesh.ts';
import { MODELS } from '../src/level/catalog.ts';

await test('the clock face and both edges of its rim stay round and aligned at every level', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async (path: string) =>
      new Response(readFileSync(new URL(`../public/assets/${path}`, import.meta.url)))
  );
  const gltf = await loadGltf(MODELS.wallClock.url);
  const clock = gltf.primitives.find((part) => !part.material.blend)!;
  const { blocks } = await buildModelIndices(clock);
  assert.equal(blocks.length, DETAIL_LEVELS);
  assert.equal(blocks[0], clock.indices);

  for (const [level, indices] of blocks.entries()) {
    if (level) assert.ok(indices.length < blocks[level - 1]!.length);
    const dial = new Set<number>();
    const inner = new Set<number>();
    const outer = new Set<number>();
    for (const i of new Set(indices)) {
      const at = i * VERTEX_FLOATS;
      const x = clock.vertices[at]!;
      const y = clock.vertices[at + 1]!;
      const z = clock.vertices[at + 2]!;
      const radius = Math.hypot(x, y);
      const degrees = Math.round((Math.atan2(y, x) * 180) / Math.PI);
      if (Math.abs(radius - 0.14) < 0.0002) dial.add(degrees);
      if (z > 0.035 && radius < 0.143) inner.add(degrees);
      if (z > 0.03 && radius > 0.158) outer.add(degrees);
    }
    // Include the arc across the seam at 180 degrees.
    const angles = [...dial.intersection(inner).intersection(outer)].sort((a, b) => a - b);
    assert.ok(angles.length);
    angles.push(angles[0]! + 360);
    for (let i = 1; i < angles.length; i++) {
      assert.ok(angles[i]! - angles[i - 1]! <= [4, 8, 12, 16][level]!, `gap in level ${level}`);
    }
  }
});
