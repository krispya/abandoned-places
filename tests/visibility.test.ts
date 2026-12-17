/// <reference types="node" />

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { mat4, quat, type Vec3 } from 'math';
import { buildChunkMesh } from '../src/frontends/webgpu/geometry.ts';
import { createVisibility } from '../src/frontends/webgpu/visibility.ts';
import { Edge, cellAt, type Cell } from '../src/level/maze.ts';

function walls(overrides: Partial<Cell>) {
  const cell = { ...cellAt({ seed: 137 }, 0, 0), ...overrides };
  const plan = { cells: [cell], ambient: new Float32Array(4) };
  return buildChunkMesh(0, 0, plan, () => 1).walls;
}

function camera(position: Vec3 = [1.2, 1.6, 3.6], yaw = 0) {
  const visibility = createVisibility();
  const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], yaw);
  const view = mat4.fromRotationTranslation(mat4.create(), rotation, position);
  mat4.invert(view, view);
  const vp = mat4.perspectiveZO(mat4.create(), Math.PI / 2, 16 / 9, 0.04, 60);
  mat4.multiply(vp, vp, view);
  const begin = () => visibility.begin(position, vp, 0.04);
  begin();
  return { ...visibility, begin };
}

await test('a solid wall hides nearby props and floor contacts, even with a false door', () => {
  const { addWalls, visible } = camera();
  addWalls(walls({ north: Edge.wall, door: true }));
  assert.equal(visible(1.2, 1, 2.15, 0.1, 1, 0.1), false);
  assert.equal(visible(1.2, 0, 1, 0.3, 0, 0.5), false);
  assert.equal(visible(1.2, 1, 2.9, 0.1, 1, 0.1), true);
  assert.equal(visible(1.2, 1, 2.1, 0.1, 1, 0.6), true);
});

await test('a real doorway exposes the whole opening, including a sliver of a wide object', () => {
  const { addWalls, visible } = camera();
  addWalls(walls({ north: Edge.doorway }));
  assert.equal(visible(1.2, 1, 1.4, 0.1, 1, 0.1), true);
  assert.equal(visible(0, 1, 1.4, 0.05, 1, 0.05), false);
  assert.equal(visible(0, 1, 1.4, 0.5, 1, 0.05), true);
});

await test('a high canopy and a wide shadow remain visible beyond a hidden trunk', () => {
  const { addWalls, visible } = camera();
  addWalls(walls({ north: Edge.wall }));
  assert.equal(visible(1.2, 1, 1.2, 0.15, 1, 0.15), false);
  assert.equal(visible(1.2, 3.5, 1.2, 0.15, 3.5, 0.15), true);
  assert.equal(visible(1.2, 0, 1.2, 3, 0, 0.3), true);
});

await test('east walls work in both directions and disappear immediately on regrowth', () => {
  for (const sign of [-1, 1]) {
    const { addWalls, visible, begin } = camera([2.4 + sign * 1.2, 1.6, 1.2], (sign * Math.PI) / 2);
    const across = () => visible(2.4 - sign * 1.2, 1, 1.2, 0.1, 1, 0.1);
    addWalls(walls({ east: Edge.wall }));
    assert.equal(across(), false);
    begin();
    addWalls(walls({ east: Edge.open }));
    assert.equal(across(), true);
  }
});

await test('a wall intersecting the near plane cannot occlude', () => {
  const { addWalls, visible } = camera([1.2, 1.6, 2.5]);
  addWalls(walls({ north: Edge.wall }));
  assert.equal(visible(1.2, 1, 1.2, 0.1, 1, 0.1), true);
});

await test('a corner pillar hides only boxes entirely behind it', () => {
  const { addWalls, visible } = camera([2.4, 1.6, 3.6]);
  addWalls(walls({ pillar: true }));
  assert.equal(visible(2.4, 1, 1.2, 0.1, 1, 0.1), false);
  assert.equal(visible(2.4, 1, 1.2, 0.6, 1, 0.1), true);
});
