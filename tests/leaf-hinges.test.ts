/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadGltf } from '../src/frontends/webgpu/gltf.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { leafHinges } from '../src/frontends/webgpu/leaf-hinges.ts';
import { MODELS } from '../src/level/catalog.ts';

await test('each Pachira blade turns as a unit and stays attached to a fixed stalk', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async (path: string) =>
      new Response(readFileSync(new URL(`../public/assets/${path}`, import.meta.url)))
  );
  const tree = await loadGltf(MODELS.tree.url, MODELS.tree.nodes);
  const { vertices, indices } = tree.primitives.find(
    (p) => p.material.name === 'pachira_aquatica_01_leaves'
  )!;
  const hinges = leafHinges(vertices, indices);
  const words = new Uint32Array(hinges.buffer);
  const blades = new Set<string>();
  const attached = new Set<string>();
  const ids: string[] = [];
  for (let i = 0; i < vertices.length / VERTEX_FLOATS; i++) {
    const axis = words[i * 4 + 3]!;
    if (vertices[i * VERTEX_FLOATS + 6]! > 0.94) assert.equal(axis, 0);
    if (!axis) continue;
    ids[i] = words.subarray(i * 4, i * 4 + 4).join(',');
    blades.add(ids[i]!);
  }
  // A triangle may bridge a blade and its fixed base, never two moving blades.
  for (let i = 0; i < indices.length; i += 3) {
    const triangle = [ids[indices[i]!], ids[indices[i + 1]!], ids[indices[i + 2]!]];
    const moving = triangle.filter(Boolean);
    if (!moving.length) continue;
    assert.ok(moving.every((id) => id === moving[0]));
    if (moving.length < 3) attached.add(moving[0]!);
  }
  assert.equal(blades.size, 50 * 5);
  assert.deepEqual(attached, blades);
});
