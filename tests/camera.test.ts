/// <reference types="node" />
import { cameraState } from '@pmndrs/klipp';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { cameraActions } from '../src/camera/actions.ts';
import { IsActive, Lens, LensState, NoiseOf, ShakenShot, Shot, View } from '../src/camera/traits.ts';
import { MoveInput } from '../src/input/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { Head, IsPlayer } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { createWorld } from '../src/world.ts';

async function walkingWorld() {
  const world = createWorld(await createPhysics(), 1);
  world.set(MoveInput, { y: 1 });
  let frame = 0;
  const run = (frames: number) => {
    for (let i = 0; i < frames; i++) runSchedule(world, (frame++ * 1000) / 60);
  };
  return { world, run };
}

await test('a camera is moved only by the pieces it was built with', async () => {
  const { world, run } = await walkingWorld();
  try {
    const shot = cameraState.create();
    shot.position = [3, 2, 1];
    const fixed = world.spawn(Shot(shot), ShakenShot, View, Lens({ fov: 40 }), LensState);
    run(120);

    const view = fixed.get(View)!;
    assert.deepEqual([...view.position], [3, 2, 1]);
    assert.deepEqual([...view.rotation], [0, 0, 0, 1]);
    assert.equal(view.fov, (40 * Math.PI) / 180);

    const head = world.queryFirst(IsPlayer)!.get(Head)!.position;
    const eyes = world.queryFirst(View, IsActive)!.get(View)!.position;
    assert.ok(Math.hypot(eyes[0] - head[0], eyes[1] - head[1], eyes[2] - head[2]) < 0.2);
    assert.ok(Math.hypot(eyes[0] - 3, eyes[2] - 1) > 1);
  } finally {
    world.destroy();
  }
});

await test('activating a camera takes the screen from the one that had it', async () => {
  const { world, run } = await walkingWorld();
  try {
    const first = world.queryFirst(IsActive)!;
    const second = cameraActions(world).spawnFirstPerson(world.queryFirst(IsPlayer)!);
    run(30);
    // A camera that joins later starts at the head it follows.
    const a = first.get(View)!.position;
    const b = second.get(View)!.position;
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.02);

    cameraActions(world).activate(second);
    assert.deepEqual([...world.query(IsActive)], [second]);
  } finally {
    world.destroy();
  }
});

await test('the noise of a camera goes with it', async () => {
  const { world, run } = await walkingWorld();
  try {
    const camera = world.queryFirst(IsActive)!;
    run(2);
    assert.equal(world.query(NoiseOf(camera)).length, 2);
    camera.destroy();
    assert.equal(world.query(NoiseOf('*')).length, 0);
  } finally {
    world.destroy();
  }
});
